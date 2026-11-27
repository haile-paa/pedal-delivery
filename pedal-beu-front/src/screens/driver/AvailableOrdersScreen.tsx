import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  StatusBar,
  TouchableOpacity,
  RefreshControl,
  Alert,
  Image,
  Platform,
  AppState,
  ActivityIndicator,
  InteractionManager,
  type AppStateStatus,
} from "react-native";
import * as Location from "expo-location";
import { useKeepAwake } from "expo-keep-awake";
import { useTheme } from "../../context/ThemeContext";
import { useRouter } from "expo-router";
import { useFocusEffect } from "@react-navigation/native";
import WebSocketService from "../../services/websocket.service";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Ionicons } from "@expo/vector-icons";
import { API_BASE_URL } from "../../utils/constants";
import { reverseGeocodeToAddress } from "../../utils/reverseGeocode";
import { fetchWithTimeout, FetchTimeoutError } from "../../utils/fetchWithTimeout";
import { alertNewOrderLocally } from "../../services/notifications.service";

// Define the expected shape of a backend order (from REST or WebSocket)
interface BackendOrder {
  id: string;
  order_number?: string;
  restaurant_id: string;
  customer_id: string;
  items: Array<{
    name: string;
    quantity: number;
    price: number;
  }>;
  total_amount: {
    total: number;
  };
  delivery_info: {
    address: {
      address: string;
      location?: {
        coordinates: [number, number]; // [lng, lat]
      };
    };
    contact_name: string;
    contact_phone: string;
    estimated_delivery?: string;
  };
  special_instructions?: string;
  payment_method: string;
  created_at: string;
  restaurant?: {
    name: string;
    address: string;
    image?: string;
    rating: number;
    location?: {
      coordinates: [number, number];
    };
  };
  customer?: {
    name: string;
    phone: string;
  };
  status?: string;
}

// Frontend Order interface used in the screen
interface Order {
  id: string;
  orderId: string;
  restaurant: {
    id: string;
    name: string;
    address: string;
    image?: string;
    rating: number;
  };
  customer: {
    id: string;
    name: string;
    phone: string;
    address: string;
    location: {
      latitude: number;
      longitude: number;
    };
  };
  amount: number;
  distance: string;
  items: Array<{
    name: string;
    quantity: number;
  }>;
  itemsCount: number;
  estimatedPreparationTime: number;
  estimatedDeliveryTime: string;
  specialInstructions?: string;
  createdAt: string;
  restaurantLocation: {
    latitude: number;
    longitude: number;
  };
  customerLocation: {
    latitude: number;
    longitude: number;
  };
  paymentMethod: string;
  status?: string;
}

interface DriverStats {
  totalDeliveries: number;
  averageRating: number;
  averageEarnings: number;
  averageTime: number;
  acceptanceRate: number;
}

// Helper to convert backend order to frontend Order
const mapBackendOrder = (backendOrder: BackendOrder): Order => {
  const restaurantLocation = backendOrder.restaurant?.location?.coordinates
    ? {
        latitude: backendOrder.restaurant.location.coordinates[1],
        longitude: backendOrder.restaurant.location.coordinates[0],
      }
    : { latitude: 0, longitude: 0 };

  const customerLocation = backendOrder.delivery_info?.address?.location
    ?.coordinates
    ? {
        latitude: backendOrder.delivery_info.address.location.coordinates[1],
        longitude: backendOrder.delivery_info.address.location.coordinates[0],
      }
    : { latitude: 0, longitude: 0 };

  return {
    id: backendOrder.id || "",
    orderId: backendOrder.order_number || backendOrder.id || "",
    restaurant: {
      id: backendOrder.restaurant_id || "",
      name: backendOrder.restaurant?.name || "Restaurant",
      address: backendOrder.restaurant?.address || "",
      image: backendOrder.restaurant?.image,
      rating: backendOrder.restaurant?.rating || 0,
    },
    customer: {
      id: backendOrder.customer_id || "",
      name: backendOrder.delivery_info?.contact_name || "Customer",
      phone: backendOrder.delivery_info?.contact_phone || "",
      address: backendOrder.delivery_info?.address?.address || "",
      location: customerLocation,
    },
    amount: backendOrder.total_amount?.total || 0,
    distance: "N/A",
    items: (backendOrder.items || []).map((item) => ({
      name: item.name || "Item",
      quantity: item.quantity || 0,
    })),
    itemsCount: (backendOrder.items || []).reduce(
      (sum, item) => sum + (item.quantity || 0),
      0,
    ),
    estimatedPreparationTime: 15,
    estimatedDeliveryTime: backendOrder.delivery_info?.estimated_delivery
      ? new Date(
          backendOrder.delivery_info.estimated_delivery,
        ).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "30 min",
    specialInstructions: backendOrder.special_instructions,
    createdAt: backendOrder.created_at || new Date().toISOString(),
    restaurantLocation,
    customerLocation,
    paymentMethod: backendOrder.payment_method || "cash",
    status: backendOrder.status,
  };
};

// Statuses that mean this driver is still actively working the order —
// used to find "the order I'm already on" among GET /orders/driver so it
// can be surfaced here even after leaving and coming back to this tab.
const ACTIVE_DRIVER_STATUSES = [
  "accepted",
  "preparing",
  "ready",
  "picked_up",
  "on_the_way",
];

const CURRENT_ORDER_STATUS_LABELS: Record<string, string> = {
  accepted: "Heading to Restaurant",
  preparing: "Heading to Restaurant",
  ready: "At Restaurant",
  picked_up: "Delivering",
  on_the_way: "Delivering",
};

// The backend now excludes/auto-cancels unassigned orders past this age
// (see FindAvailableOrders' created_at cutoff and the sweep ticker in
// main.go). This is a client-side belt-and-suspenders match for the same
// window — it prunes an order that crosses 30 minutes while just sitting
// in this screen's already-fetched list, in the gap before the backend's
// own once-a-minute sweep would otherwise remove it.
const STALE_ORDER_MS = 30 * 60 * 1000;
const isStaleOrder = (createdAt: string) =>
  Date.now() - new Date(createdAt).getTime() > STALE_ORDER_MS;

const AvailableOrdersScreen: React.FC = () => {
  useKeepAwake();

  const { colors, isDark } = useTheme();
  const styles = getStyles(colors);
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const [availableOrders, setAvailableOrders] = useState<Order[]>([]);
  const [driverLocation, setDriverLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  useEffect(() => {
    driverLocationRef.current = driverLocation;
  }, [driverLocation]);
  const [driverStats, setDriverStats] = useState<DriverStats>({
    totalDeliveries: 0,
    averageRating: 0,
    averageEarnings: 0,
    averageTime: 0,
    acceptanceRate: 0,
  });
  const [isOnline, setIsOnline] = useState(true);
  const [activeFilters, setActiveFilters] = useState({
    nearby: true,
    highValue: false,
    quickDelivery: false,
    all: false,
  });
  const [loading, setLoading] = useState(true);
  // The order this driver already accepted and is actively delivering, if
  // any. Previously, accepting an order removed it from `availableOrders`
  // and the only way back to it was whatever screen you navigated to next
  // — leaving this tab and coming back had nowhere to show it, so it
  // looked like the order had vanished (it hadn't; the backend still had
  // it, just nothing here queried for it).
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const appState = useRef(AppState.currentState);
  const locationInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  // handleNewOrder is passed to WebSocketService.on() from connectWebSocket,
  // which (see wsListenersRegistered below) only runs its .on() calls once
  // per mount — so handleNewOrder's driverLocation would otherwise be
  // permanently frozen at whatever it was on the render connectWebSocket
  // first ran in (usually null, before the first GPS fix ever resolves).
  // Reading a ref instead of the closed-over state keeps distance calc
  // live without needing to re-register the listener on every location
  // update.
  const driverLocationRef = useRef<typeof driverLocation>(null);
  // Guards connectWebSocket()'s WebSocketService.on(...) calls so they
  // only ever run once per mount. connectWebSocket() itself gets called
  // repeatedly — on every app foreground (see isComingToForeground below)
  // and on every online-toggle — and WebSocketService.on() has no
  // dedup, so each of those calls was stacking 5 more listeners on top
  // of the last. A single incoming order:new was then firing
  // handleNewOrder (and the Alert.alert it schedules) once per
  // accumulated listener — the repeated Alert windows attaching/detaching
  // in quick succession is the "blink blink" on new orders, and the
  // growing pile of duplicate work on every message is why things got
  // slower the longer a shift went on.
  const wsListenersRegistered = useRef(false);
  // Guards against overlapping initializeDriver() runs. Every one of those
  // calls does setLoading(true) ... await ... setLoading(false), and until
  // now nothing stopped a second call from starting before the first had
  // finished (e.g. a second AppState "foreground" transition arriving
  // while the first initializeDriver() was still mid-flight on a slow/
  // cold-starting backend). Two overlapping runs race to flip `loading`
  // independently of each other, and whichever finishes last wins — which
  // is exactly the rapid Loading-spinner/order-card flicker this was
  // causing on screen. Only one run is now allowed in flight at a time;
  // anything that fires while one is already running is simply skipped
  // (whatever triggered it — foreground, mount, a retry — the in-flight
  // run is already about to fetch the same fresh data anyway).
  const isInitializingRef = useRef(false);
  // Second video (VID_20260829_001136_416.mp4) showed the Loading-spinner/
  // order-card flicker continuing non-stop for the full ~9s clip, not just
  // a couple of overlapping calls settling out — so on top of blocking
  // *overlapping* runs (isInitializingRef above), something is also firing
  // brand new initializeDriver() calls back-to-back, in rapid sequence,
  // indefinitely. The most likely trigger is handleAppStateChange: some
  // Android builds are known to fire spurious/rapid AppState "change"
  // events (edge panels, always-on-display, split screen, etc.) that don't
  // correspond to any real backgrounding, and each one this screen reads
  // as "coming to foreground" and re-runs the whole init sequence. Rather
  // than trying to filter which AppState events are "real" (device/OS-
  // specific and unreliable to detect from JS), this throttles
  // initializeDriver() itself: no matter what's calling it or how often,
  // it won't actually re-run within MIN_REINIT_INTERVAL_MS of its last
  // run. The very first call (on mount) always goes through.
  const lastInitAtRef = useRef(0);
  const MIN_REINIT_INTERVAL_MS = 4000;

  useEffect(() => {
    initializeDriver();

    const subscription = AppState.addEventListener(
      "change",
      handleAppStateChange,
    );

    // Prunes any order that crosses the 30-minute mark while just sitting
    // in an already-fetched list — isStaleOrder() at fetch/push time only
    // keeps a stale one from being added in the first place.
    const staleCheckInterval = setInterval(() => {
      setAvailableOrders((prev) =>
        prev.filter((order) => !isStaleOrder(order.createdAt)),
      );
    }, 60 * 1000);

    return () => {
      subscription.remove();
      clearInterval(staleCheckInterval);
      if (locationInterval.current) {
        clearInterval(locationInterval.current);
      }
      // Not calling WebSocketService.disconnect() here — this screen is a
      // tab (see app/(driver)/_layout.tsx) that stays mounted for the
      // driver's whole session, so this cleanup only really runs at
      // logout, which now disconnects centrally in AppStateContext.logout.
      // Disconnecting from here too used to race with that, and — more
      // importantly — used to fire from the *background* AppState handler
      // below on every single app backgrounding (see the removed branch),
      // which permanently blocked websocket.service.ts's own auto-
      // reconnect until this screen happened to reconnect it again.
      //
      // We DO still detach this screen's own 5 listeners here, though.
      // wsListenersRegistered only stops connectWebSocket() from
      // double-registering *within a single mount* — if this screen ever
      // does unmount and remount (a future navigation change, Fast
      // Refresh in dev, etc.) while the guard flag itself isn't reset,
      // the old listeners were never removed from the shared
      // WebSocketService singleton, so the next mount's connectWebSocket()
      // piled a second full set on top. Every subsequent WS event then
      // fired every stacked copy — extra Alerts, and overlapping
      // setLoading()/setAvailableOrders() calls racing each other, which
      // is what showed up on screen as the Loading-spinner/order-card
      // flicker. Removing them here (and resetting the guard) makes a
      // remount start clean instead of stacking onto whatever the last
      // mount left behind.
      if (wsListenersRegistered.current) {
        WebSocketService.off("connect", handleWSConnect);
        WebSocketService.off("disconnect", handleWSDisconnect);
        WebSocketService.off("order:new", handleNewOrder);
        WebSocketService.off("order:cancelled", handleOrderCancelled);
        WebSocketService.off("order:taken", handleOrderTaken);
        wsListenersRegistered.current = false;
      }
    };
  }, []);

  const initializeDriver = async () => {
    if (isInitializingRef.current) {
      console.log("initializeDriver already in progress — skipping overlap");
      return;
    }
    const now = Date.now();
    if (
      lastInitAtRef.current !== 0 &&
      now - lastInitAtRef.current < MIN_REINIT_INTERVAL_MS
    ) {
      console.log("initializeDriver called too soon — throttling");
      return;
    }
    lastInitAtRef.current = now;
    isInitializingRef.current = true;
    try {
      setLoading(true);

      // Get driver location — capture the returned value directly since
      // React state (setDriverLocation) won't have flushed by the time
      // the next line runs.
      const location = await getDriverLocation();

      // Connect to WebSocket
      await connectWebSocket();

      // These three were previously sequential `await`s under one shared
      // try/finally. Backend is on Render's free tier, which cold-starts
      // after ~15min idle (30-90+s to wake up) — with plain fetch() and
      // no timeout, if the *first* of these hung on a cold start, the
      // other two never even ran, and setLoading(false) in the finally
      // below never fired, leaving the spinner up indefinitely with no
      // error shown (this is what showed up as Available Orders stuck on
      // "Loading available orders..." forever). fetchWithTimeout (used
      // inside each of these now) turns a hang into a rejection after
      // 20s instead of never settling; running them concurrently means a
      // slow one doesn't also delay the other two, and one timing out
      // doesn't stop the ones that did succeed from populating.
      const results = await Promise.allSettled([
        fetchAvailableOrders(location),
        fetchDriverStats(),
        fetchCurrentOrder(),
      ]);

      const anyTimedOut = results.some(
        (r) => r.status === "rejected" && r.reason instanceof FetchTimeoutError,
      );
      if (anyTimedOut) {
        Alert.alert(
          "Slow connection",
          "The server is taking longer than usual to respond (it may be waking up from being idle). Pull down to refresh in a moment.",
        );
      }

      // Start periodic location updates if online
      if (isOnline) {
        startLocationUpdates();
      }
    } catch (error) {
      console.error("Initialization error:", error);
      Alert.alert("Error", "Failed to initialize driver app");
    } finally {
      setLoading(false);
      isInitializingRef.current = false;
    }
  };

  const getDriverLocation = async (): Promise<{
    latitude: number;
    longitude: number;
  } | null> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        console.warn("Location permission denied");
        return null;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const { latitude, longitude } = pos.coords;
      setDriverLocation({ latitude, longitude });
      if (isOnline) {
        WebSocketService.sendDriverLocation(latitude, longitude);
      }
      // Return the value directly so callers don't have to wait on React
      // state (setDriverLocation above hasn't flushed by the time this
      // function returns), which was why fetchAvailableOrders used to run
      // with a stale null driverLocation right after this call.
      return { latitude, longitude };
    } catch (error) {
      console.error("Location error:", error);
      return null;
    }
  };

  const startLocationUpdates = () => {
    if (locationInterval.current) clearInterval(locationInterval.current);
    locationInterval.current = setInterval(async () => {
      if (!isOnline) return;
      try {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        const { latitude, longitude } = pos.coords;
        setDriverLocation({ latitude, longitude });
        WebSocketService.sendDriverLocation(latitude, longitude);
      } catch (e) {
        // location temporarily unavailable — skip this tick
      }
    }, 10000); // every 10 seconds
  };

  const handleWSConnect = () => {
    console.log("Driver WebSocket connected");
    setIsOnline(true);
  };

  const handleWSDisconnect = () => {
    console.log("Driver WebSocket disconnected");
    setIsOnline(false);
  };

  const connectWebSocket = async () => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      if (!token) {
        Alert.alert("Error", "You are not logged in");
        router.replace("/(auth)/welcome");
        return;
      }

      if (!wsListenersRegistered.current) {
        wsListenersRegistered.current = true;

        WebSocketService.on("connect", handleWSConnect);
        WebSocketService.on("disconnect", handleWSDisconnect);

        WebSocketService.on("order:new", handleNewOrder);
        WebSocketService.on("order:cancelled", handleOrderCancelled);
        WebSocketService.on("order:taken", handleOrderTaken);
      }

      // connect() now returns a real promise that resolves once the
      // handshake actually completes — awaiting it here prevents any
      // race where messages are sent before the socket is open.
      await WebSocketService.connect(token);
    } catch (error) {
      console.error("WebSocket connection error:", error);
    }
  };

  const handleAppStateChange = (nextAppState: AppStateStatus) => {
    const isComingToForeground =
      (appState.current === "inactive" || appState.current === "background") &&
      nextAppState === "active";
    const isGoingToBackground =
      nextAppState === "inactive" || nextAppState === "background";

    if (isComingToForeground) {
      // App came to foreground — refresh location/orders and resume the
      // periodic location updates. The socket itself doesn't need
      // reconnecting here: websocket.service.ts already listens for this
      // same transition and reconnects on its own (see
      // handleAppStateChange there), so this only needs to refresh this
      // screen's own data.
      initializeDriver();
    } else if (isGoingToBackground) {
      // Just pause the GPS polling to save battery — NOT the socket.
      // Disconnecting the socket used to happen here too and would set
      // intentionalClose=true on the shared connection, which blocks
      // websocket.service.ts's own reconnect-on-foreground logic — so
      // instead of the connection recovering automatically when you came
      // back (e.g. from a phone call or Maps for directions), it stayed
      // dead until something else happened to reconnect it. The OS may
      // still suspend the raw socket while backgrounded (that part is
      // outside any app's control), but we no longer fight our own
      // recovery logic when it comes back.
      if (locationInterval.current) {
        clearInterval(locationInterval.current);
        locationInterval.current = null;
      }
    }

    appState.current = nextAppState;
  };

  const handleNewOrder = (data: BackendOrder) => {
    const order = mapBackendOrder(data);
    if (isStaleOrder(order.createdAt)) return;
    alertNewOrderLocally(order.id, order.amount);
    // Calculate distance if driver location is available
    if (driverLocationRef.current) {
      const dist = calculateDistance(
        driverLocationRef.current.latitude,
        driverLocationRef.current.longitude,
        order.restaurantLocation.latitude,
        order.restaurantLocation.longitude,
      );
      order.distance = `${dist.toFixed(1)} km`;
    }

    setAvailableOrders((prev) => {
      if (prev.some((o) => o.id === order.id)) return prev;
      return [order, ...prev];
    });

    // The Alert used to fire in the same tick as the setAvailableOrders()
    // above, which inserts a brand-new row at the top of the list. That
    // meant a new FlatList item mounting and a native AlertDialog attaching
    // to the Activity window landed in the same Fabric commit — the same
    // class of "addViewAt: ... already has a parent" crash we hit on the
    // checkout screen. Deferring the alert until after the list insert has
    // actually settled avoids the collision.
    InteractionManager.runAfterInteractions(() => {
      Alert.alert(
        "🎉 New Order Available!",
        `New order from ${order.restaurant.name} for ${order.amount.toFixed(
          2,
        )} Birr`,
        [
          {
            text: "Ignore",
            style: "cancel",
          },
          {
            text: "View",
            onPress: () => {
              // Optionally scroll to the order
            },
          },
        ],
      );
    });
  };

  const handleOrderCancelled = (data: { orderId: string }) => {
    setAvailableOrders((prev) =>
      prev.filter((order) => order.id !== data.orderId),
    );
    setCurrentOrder((prev) => (prev && prev.id === data.orderId ? null : prev));
  };

  const handleOrderTaken = async (data: {
    orderId: string;
    driverId: string;
  }) => {
    // If another driver took the order, remove it from available list
    const driverId = await AsyncStorage.getItem("userId");
    if (data.driverId !== driverId) {
      setAvailableOrders((prev) =>
        prev.filter((order) => order.id !== data.orderId),
      );
    }
  };

  const fetchAvailableOrders = async (
    locationOverride?: { latitude: number; longitude: number } | null,
  ) => {
    try {
      const token = await AsyncStorage.getItem("accessToken");

      // Prefer the location passed in directly (e.g. right after
      // getDriverLocation() resolves) over the driverLocation state, since
      // state updates from setDriverLocation() haven't necessarily flushed
      // yet when this is called right after getDriverLocation().
      const loc = locationOverride ?? driverLocation;

      if (!loc) {
        console.warn("Driver location not available yet");
        return;
      }

      const { latitude, longitude } = loc;
      const url = `${API_BASE_URL}/driver/orders/available?lat=${latitude}&lng=${longitude}&radius=5000`;
      const response = await fetchWithTimeout(url, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });

      const data = await response.json();

      if (response.ok) {
        // Backend returns null (not []) when there are no matching orders —
        // guard against that before mapping, which was causing
        // "Cannot read property 'map' of null".
        const rawOrders: BackendOrder[] = Array.isArray(data) ? data : [];

        const orders = rawOrders
          .filter((order) => !isStaleOrder(order.created_at))
          .map((order) => {
          const mapped = mapBackendOrder(order);
          const dist = calculateDistance(
            latitude,
            longitude,
            mapped.restaurantLocation.latitude,
            mapped.restaurantLocation.longitude,
          );
          mapped.distance = `${dist.toFixed(1)} km`;
          return mapped;
        });
        setAvailableOrders(orders);
        resolveMissingRestaurantAddresses(orders);
      } else {
        throw new Error(
          data?.error || data?.message || "Failed to fetch orders",
        );
      }
    } catch (error) {
      console.error("Fetch orders error:", error);
      // A plain network/server error here is worth telling the driver
      // about immediately (their own catch below already does that for
      // other errors) — but a *timeout* specifically also needs to reach
      // initializeDriver's Promise.allSettled so it can show one combined
      // "server's waking up" message instead of stacking a separate
      // alert per endpoint that timed out.
      if (error instanceof FetchTimeoutError) throw error;
      Alert.alert("Error", "Could not load available orders");
    }
  };

  // Some restaurants were created without an address on file (an older,
  // less strict version of restaurant onboarding). When that happens but
  // the restaurant still has real coordinates, reverse-geocode those
  // coordinates on-device so drivers see a usable pickup location instead
  // of "No address on file". Runs after the orders are already shown, so
  // it never blocks the list from rendering.
  const resolveMissingRestaurantAddresses = async (orders: Order[]) => {
    const needsAddress = orders.filter(
      (o) =>
        !o.restaurant.address &&
        (o.restaurantLocation.latitude || o.restaurantLocation.longitude),
    );
    if (needsAddress.length === 0) return;

    for (const order of needsAddress) {
      const resolved = await reverseGeocodeToAddress(
        order.restaurantLocation.latitude,
        order.restaurantLocation.longitude,
      );
      if (resolved) {
        setAvailableOrders((prev) =>
          prev.map((o) =>
            o.id === order.id
              ? { ...o, restaurant: { ...o.restaurant, address: resolved } }
              : o,
          ),
        );
      }
    }
  };

  // Looks up whether this driver already has an order in progress (any
  // status between "accepted" and "on_the_way") and surfaces it as
  // `currentOrder`. Called on init, on pull-to-refresh, and whenever this
  // tab regains focus, so returning here after accepting an order (or
  // after visiting Order Detail / Navigate) always shows it if it's still
  // active, and clears it automatically once it's delivered or cancelled.
  const fetchCurrentOrder = async () => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/orders/driver?page=1&limit=5`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      );
      if (!response.ok) return;
      const data = await response.json();
      const orders: BackendOrder[] = Array.isArray(data?.orders)
        ? data.orders
        : [];
      const active = orders.find((o: any) =>
        ACTIVE_DRIVER_STATUSES.includes(o.status),
      );
      setCurrentOrder(active ? mapBackendOrder(active) : null);
    } catch (error) {
      console.error("Fetch current order error:", error);
      if (error instanceof FetchTimeoutError) throw error;
    }
  };

  const fetchDriverStats = async () => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      const response = await fetchWithTimeout(`${API_BASE_URL}/driver/stats`, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        // Fallback to default stats
        setDriverStats({
          totalDeliveries: 0,
          averageRating: 0,
          averageEarnings: 0,
          averageTime: 0,
          acceptanceRate: 0,
        });
        return;
      }

      const text = await response.text();
      try {
        const data = JSON.parse(text);
        setDriverStats(data);
      } catch (e) {
        console.error("Invalid JSON from stats endpoint:", text);
        setDriverStats({
          totalDeliveries: 0,
          averageRating: 0,
          averageEarnings: 0,
          averageTime: 0,
          acceptanceRate: 0,
        });
      }
    } catch (error) {
      console.error("Fetch stats error:", error);
      setDriverStats({
        totalDeliveries: 0,
        averageRating: 0,
        averageEarnings: 0,
        averageTime: 0,
        acceptanceRate: 0,
      });
      if (error instanceof FetchTimeoutError) throw error;
    }
  };

  const calculateDistance = (
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ): number => {
    const R = 6371; // Earth's radius in km
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    const location = await getDriverLocation();
    await Promise.all([
      fetchAvailableOrders(location),
      fetchDriverStats(),
      fetchCurrentOrder(),
    ]);
    setRefreshing(false);
  };

  // Re-check for an in-progress order every time this tab regains focus —
  // this is what actually fixes "I accepted an order and now I can't find
  // it": leaving for Order Detail / Navigate and coming back used to never
  // re-query anything, so this screen's picture of the world was frozen
  // from the moment it first loaded.
  useFocusEffect(
    useCallback(() => {
      fetchCurrentOrder();
    }, []),
  );

  const handleAcceptOrder = async (orderId: string) => {
    try {
      const token = await AsyncStorage.getItem("accessToken");
      const response = await fetch(
        `${API_BASE_URL}/driver/orders/${orderId}/accept`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        },
      );

      const data = await response.json();

      if (response.ok) {
        // Remove order from available list
        setAvailableOrders((prev) => {
          const accepted = prev.find((order) => order.id === orderId);
          if (accepted) setCurrentOrder({ ...accepted, status: "accepted" });
          return prev.filter((order) => order.id !== orderId);
        });

        // Notify customer via WebSocket
        const driverId = await AsyncStorage.getItem("userId");
        const driverName = await AsyncStorage.getItem("userName");
        const driverPhone = await AsyncStorage.getItem("userPhone");
        const driverProfilePic = await AsyncStorage.getItem("userAvatar");

        WebSocketService.emit("driver:accepted", {
          orderId,
          driverId,
          driverInfo: {
            name: driverName || "Driver",
            phone: driverPhone || "",
            profile_picture: driverProfilePic || "",
          },
        });

        // The setAvailableOrders() above removes this card from the list in
        // this render pass. Navigating and showing a native Alert in the
        // very same tick landed a screen mount + dialog attach in the same
        // Fabric commit as that card removal — the same
        // "addViewAt: ... already has a parent" crash fixed in
        // handleNewOrder above, just triggered from the Accept button
        // instead. Deferring both until after the list update has actually
        // settled avoids the collision.
        InteractionManager.runAfterInteractions(() => {
          // Navigate to order details
          router.push({
            pathname: "/(driver)/order-detail" as any,
            params: { orderId },
          });

          Alert.alert(
            "✅ Order Accepted!",
            "You have accepted the order. Navigate to the restaurant for pickup.",
            [{ text: "Proceed" }],
          );
        });
      } else {
        throw new Error(data.message || "Failed to accept order");
      }
    } catch (error: any) {
      Alert.alert("Error", error.message || "Failed to accept order");
    }
  };

  const handleRejectOrder = async (orderId: string) => {
    Alert.alert("Reject Order", "Are you sure you want to reject this order?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Reject",
        style: "destructive",
        onPress: async () => {
          try {
            const token = await AsyncStorage.getItem("accessToken");
            await fetch(`${API_BASE_URL}/driver/orders/${orderId}/reject`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
              },
            });

            setAvailableOrders((prev) =>
              prev.filter((order) => order.id !== orderId),
            );
          } catch (error) {
            console.error("Reject order error:", error);
          }
        },
      },
    ]);
  };

  const handleAcceptAll = () => {
    if (availableOrders.length === 0) return;

    Alert.alert(
      "Accept All Orders",
      `Are you sure you want to accept all ${availableOrders.length} available orders?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Accept All",
          onPress: async () => {
            try {
              const token = await AsyncStorage.getItem("accessToken");

              // Accept the first order and navigate to it
              const firstOrder = availableOrders[0];
              await handleAcceptOrder(firstOrder.id);

              // Reject the rest
              const remainingOrders = availableOrders.slice(1);
              for (const order of remainingOrders) {
                await fetch(
                  `${API_BASE_URL}/driver/orders/${order.id}/reject`,
                  {
                    method: "POST",
                    headers: {
                      Authorization: `Bearer ${token}`,
                      "Content-Type": "application/json",
                    },
                  },
                );
              }

              setAvailableOrders([]);
            } catch (error) {
              console.error("Accept all error:", error);
            }
          },
        },
      ],
    );
  };

  const handleToggleOnlineStatus = () => {
    const newStatus = !isOnline;
    setIsOnline(newStatus);

    if (newStatus) {
      connectWebSocket();
      if (driverLocation) {
        startLocationUpdates();
      }
    } else {
      if (locationInterval.current) {
        clearInterval(locationInterval.current);
      }
      WebSocketService.disconnect();
    }

    // Same reasoning as handleAcceptOrder above: setIsOnline() re-renders
    // the header badge/dot in this pass, so the Alert is deferred until
    // that's settled instead of firing in the same tick.
    InteractionManager.runAfterInteractions(() => {
      if (newStatus) {
        Alert.alert(
          "✅ You're Online",
          "You will now receive new order notifications",
        );
      } else {
        Alert.alert("⏸️ You're Offline", "You won't receive new orders");
      }
    });
  };

  const handleFilterPress = (filter: keyof typeof activeFilters) => {
    setActiveFilters((prev) => {
      const newFilters = { ...prev };

      newFilters[filter] = !prev[filter];

      if (filter === "all" && newFilters[filter]) {
        newFilters.nearby = false;
        newFilters.highValue = false;
        newFilters.quickDelivery = false;
      } else if (newFilters[filter]) {
        newFilters.all = false;
      }

      return newFilters;
    });
  };

  const getFilteredOrders = () => {
    return availableOrders.filter((order) => {
      if (activeFilters.all) return true;

      const filters = [];
      if (activeFilters.nearby) {
        const distance = parseFloat(order.distance.replace(" km", ""));
        filters.push(distance <= 5);
      }
      if (activeFilters.highValue) {
        filters.push(order.amount >= 30);
      }
      if (activeFilters.quickDelivery) {
        filters.push(order.estimatedPreparationTime <= 20);
      }

      return filters.some(Boolean);
    });
  };

  const renderOrderCard = (order: Order, index: number) => (
    <View key={order.id} style={styles.orderCard}>
      <View style={styles.orderHeader}>
        <View style={styles.restaurantInfo}>
          {order.restaurant.image ? (
            <Image
              source={{ uri: order.restaurant.image }}
              style={styles.restaurantImage}
            />
          ) : (
            <View style={styles.restaurantIcon}>
              <Ionicons name='restaurant' size={20} color={colors.white} />
            </View>
          )}
          <View style={styles.restaurantDetails}>
            <Text style={styles.restaurantName}>{order.restaurant.name}</Text>
            <View style={styles.restaurantMeta}>
              <Ionicons name='star' size={12} color={colors.warning} />
              <Text style={styles.restaurantRating}>
                {order.restaurant.rating.toFixed(1)}
              </Text>
              <Ionicons name='location' size={12} color={colors.gray500} />
              <Text style={styles.restaurantDistance}>{order.distance}</Text>
            </View>
          </View>
        </View>
        <View style={styles.orderAmount}>
          <Text style={styles.amountValue}>{order.amount.toFixed(2)} Birr</Text>
          <Text style={styles.amountLabel}>Total</Text>
        </View>
      </View>

      <View style={styles.orderBody}>
        <View style={styles.orderDetails}>
          <View style={styles.detailRow}>
            <Ionicons name='person' size={16} color={colors.gray600} />
            <Text style={styles.detailText}>{order.customer.name}</Text>
          </View>
          <View style={styles.detailRow}>
            <Ionicons
              name='restaurant-outline'
              size={16}
              color={colors.gray600}
            />
            <Text style={styles.detailText} numberOfLines={2}>
              Pickup: {order.restaurant.address || "No address on file"}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Ionicons
              name='location-outline'
              size={16}
              color={colors.gray600}
            />
            <Text style={styles.detailText} numberOfLines={2}>
              Drop-off: {order.customer.address || "No address on file"}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Ionicons name='cube' size={16} color={colors.gray600} />
            <Text style={styles.detailText}>{order.itemsCount} items</Text>
          </View>
          <View style={styles.detailRow}>
            <Ionicons name='time' size={16} color={colors.gray600} />
            <Text style={styles.detailText}>{order.estimatedDeliveryTime}</Text>
          </View>
          {order.specialInstructions && (
            <View style={styles.detailRow}>
              <Ionicons name='document-text' size={16} color={colors.gray600} />
              <Text style={styles.detailText} numberOfLines={1}>
                Note: {order.specialInstructions}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.orderActions}>
          <TouchableOpacity
            style={styles.rejectButton}
            onPress={() => handleRejectOrder(order.id)}
          >
            <Ionicons name='close' size={20} color={colors.error} />
            <Text style={styles.rejectButtonText}>Reject</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.acceptButton}
            onPress={() => handleAcceptOrder(order.id)}
          >
            <Ionicons name='checkmark' size={20} color={colors.white} />
            <Text style={styles.acceptButtonText}>Accept</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.orderFooter}>
        <Text style={styles.orderTime}>
          Ordered{" "}
          {new Date(order.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </Text>
        <View style={styles.paymentBadge}>
          <Ionicons
            name={order.paymentMethod === "cash" ? "cash" : "card"}
            size={12}
            color={colors.white}
          />
          <Text style={styles.paymentText}>
            {order.paymentMethod === "cash" ? "Cash" : "Digital"}
          </Text>
        </View>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <Text style={styles.title}>Available Orders</Text>
          <TouchableOpacity
            style={[
              styles.onlineToggle,
              isOnline ? styles.online : styles.offline,
            ]}
            onPress={handleToggleOnlineStatus}
          >
            <View
              style={[
                styles.onlineDot,
                isOnline ? styles.dotOnline : styles.dotOffline,
              ]}
            />
            <Text style={styles.onlineText}>
              {isOnline ? "Online" : "Offline"}
            </Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.subtitle}>
          {availableOrders.length} order
          {availableOrders.length !== 1 ? "s" : ""} available near you
        </Text>
      </View>

      <ScrollView
        style={styles.scrollView}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Current Delivery — the order this driver already accepted and
            is actively working, if any. Always re-checked on focus (see
            fetchCurrentOrder) so it can't go "missing" after navigating
            away and back. */}
        {currentOrder && (
          <TouchableOpacity
            style={styles.currentOrderCard}
            onPress={() =>
              router.push({
                pathname: "/(driver)/order-detail" as any,
                params: { orderId: currentOrder.id },
              })
            }
            activeOpacity={0.85}
          >
            <View style={styles.currentOrderBadge}>
              <Ionicons name='bicycle' size={14} color={colors.white} />
              <Text style={styles.currentOrderBadgeText}>
                {CURRENT_ORDER_STATUS_LABELS[currentOrder.status || ""] ||
                  "In Progress"}
              </Text>
            </View>
            <View style={styles.currentOrderRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.currentOrderTitle}>
                  {currentOrder.restaurant.name}
                </Text>
                <Text style={styles.currentOrderSubtitle}>
                  Order #{currentOrder.orderId} ·{" "}
                  {currentOrder.amount.toFixed(2)} Birr
                </Text>
              </View>
              <Ionicons name='chevron-forward' size={22} color={colors.white} />
            </View>
          </TouchableOpacity>
        )}

        {/* Stats */}
        <View style={styles.statsContainer}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>{driverStats.totalDeliveries}</Text>
            <Text style={styles.statLabel}>Deliveries</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>
              {driverStats.averageRating.toFixed(1)}
            </Text>
            <Text style={styles.statLabel}>Rating</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>
              {driverStats.averageEarnings.toFixed(1)} Birr
            </Text>
            <Text style={styles.statLabel}>Avg/Order</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>
              {driverStats.acceptanceRate.toFixed(1)}%
            </Text>
            <Text style={styles.statLabel}>Acceptance</Text>
          </View>
        </View>

        {/* Filters */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.filtersContainer}
          contentContainerStyle={styles.filtersContent}
        >
          <TouchableOpacity
            style={[
              styles.filterButton,
              activeFilters.all && styles.filterButtonActive,
            ]}
            onPress={() => handleFilterPress("all")}
          >
            <Text
              style={[
                styles.filterText,
                activeFilters.all && styles.filterTextActive,
              ]}
            >
              All
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.filterButton,
              activeFilters.nearby && styles.filterButtonActive,
            ]}
            onPress={() => handleFilterPress("nearby")}
          >
            <Ionicons
              name='location'
              size={16}
              color={activeFilters.nearby ? colors.white : colors.gray600}
            />
            <Text
              style={[
                styles.filterText,
                activeFilters.nearby && styles.filterTextActive,
              ]}
            >
              Nearby
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.filterButton,
              activeFilters.highValue && styles.filterButtonActive,
            ]}
            onPress={() => handleFilterPress("highValue")}
          >
            <Ionicons
              name='trending-up'
              size={16}
              color={activeFilters.highValue ? colors.white : colors.gray600}
            />
            <Text
              style={[
                styles.filterText,
                activeFilters.highValue && styles.filterTextActive,
              ]}
            >
              High Value
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.filterButton,
              activeFilters.quickDelivery && styles.filterButtonActive,
            ]}
            onPress={() => handleFilterPress("quickDelivery")}
          >
            <Ionicons
              name='flash'
              size={16}
              color={
                activeFilters.quickDelivery ? colors.white : colors.gray600
              }
            />
            <Text
              style={[
                styles.filterText,
                activeFilters.quickDelivery && styles.filterTextActive,
              ]}
            >
              Quick
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {/* Orders List */}
        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size='large' color={colors.primary} />
            <Text style={styles.loadingText}>Loading available orders...</Text>
          </View>
        ) : getFilteredOrders().length === 0 ? (
          <View style={styles.emptyState}>
            <Ionicons name='fast-food' size={60} color={colors.gray300} />
            <Text style={styles.emptyTitle}>No orders available</Text>
            <Text style={styles.emptyMessage}>
              {isOnline
                ? "New orders will appear here when they become available. Try refreshing or check back later."
                : "You are currently offline. Go online to receive orders."}
            </Text>
            {!isOnline && (
              <TouchableOpacity
                style={styles.goOnlineButton}
                onPress={handleToggleOnlineStatus}
              >
                <Text style={styles.goOnlineText}>Go Online</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <View style={styles.ordersList}>
            {getFilteredOrders().map((order, index) =>
              renderOrderCard(order, index),
            )}
          </View>
        )}

        {/* Map Preview */}
        {driverLocation && availableOrders.length > 0 && (
          <View style={styles.mapPreviewContainer}>
            <Text style={styles.mapTitle}>Orders in Your Area</Text>
            <View style={styles.mapPreview}>
              <View style={styles.mapPlaceholder}>
                <Ionicons name='map' size={40} color={colors.gray400} />
                <Text style={styles.mapPlaceholderText}>Map Preview</Text>
              </View>
              <View style={styles.mapStats}>
                <Text style={styles.mapStat}>
                  🚴 {availableOrders.length} orders within 5km radius
                </Text>
                <Text style={styles.mapStat}>
                  ⏱️ Average wait time: 15-25 minutes
                </Text>
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      {/* Accept All Button (if multiple orders) */}
      {availableOrders.length > 1 && (
        <View style={styles.footer}>
          <TouchableOpacity
            style={styles.acceptAllButton}
            onPress={handleAcceptAll}
          >
            <Ionicons name='checkmark-done' size={20} color={colors.white} />
            <Text style={styles.acceptAllText}>
              Accept All {availableOrders.length} Orders
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const getStyles = (colors: any) =>
  StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollView: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === "ios" ? 60 : 40,
    paddingBottom: 20,
    backgroundColor: colors.white,
  },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  title: {
    fontSize: 28,
    fontWeight: "bold",
    color: colors.gray900,
  },
  onlineToggle: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 6,
  },
  online: {
    backgroundColor: colors.success + "20",
  },
  offline: {
    backgroundColor: colors.gray200,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: colors.success,
  },
  dotOffline: {
    backgroundColor: colors.gray500,
  },
  onlineText: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.gray700,
  },
  subtitle: {
    fontSize: 16,
    color: colors.gray600,
  },
  currentOrderCard: {
    marginHorizontal: 20,
    marginTop: 16,
    padding: 16,
    borderRadius: 16,
    backgroundColor: colors.primary,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 6,
  },
  currentOrderBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "rgba(255,255,255,0.2)",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 6,
    marginBottom: 10,
  },
  currentOrderBadgeText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: "700",
  },
  currentOrderRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  currentOrderTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: colors.white,
    marginBottom: 2,
  },
  currentOrderSubtitle: {
    fontSize: 13,
    color: "rgba(255,255,255,0.85)",
  },
  statsContainer: {
    flexDirection: "row",
    backgroundColor: colors.white,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.gray200,
  },
  statCard: {
    flex: 1,
    alignItems: "center",
  },
  statValue: {
    fontSize: 18,
    fontWeight: "bold",
    color: colors.primary,
    marginBottom: 4,
  },
  statLabel: {
    fontSize: 12,
    color: colors.gray600,
  },
  filtersContainer: {
    backgroundColor: colors.white,
    paddingVertical: 16,
  },
  filtersContent: {
    paddingHorizontal: 20,
    gap: 12,
  },
  filterButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.gray200,
    gap: 6,
  },
  filterButtonActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  filterText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.gray600,
  },
  filterTextActive: {
    color: colors.white,
  },
  ordersList: {
    paddingHorizontal: 20,
    paddingVertical: 20,
    gap: 16,
  },
  orderCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    padding: 16,
    shadowColor: colors.shadow,
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  orderHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  restaurantInfo: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    gap: 12,
  },
  restaurantImage: {
    width: 50,
    height: 50,
    borderRadius: 8,
  },
  restaurantIcon: {
    width: 50,
    height: 50,
    borderRadius: 8,
    backgroundColor: colors.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  restaurantDetails: {
    flex: 1,
  },
  restaurantName: {
    fontSize: 16,
    fontWeight: "bold",
    color: colors.gray800,
    marginBottom: 4,
  },
  restaurantMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  restaurantRating: {
    fontSize: 12,
    color: colors.gray600,
    marginRight: 8,
  },
  restaurantDistance: {
    fontSize: 12,
    color: colors.gray600,
  },
  orderAmount: {
    alignItems: "flex-end",
  },
  amountValue: {
    fontSize: 20,
    fontWeight: "bold",
    color: colors.primary,
    marginBottom: 2,
  },
  amountLabel: {
    fontSize: 12,
    color: colors.gray600,
  },
  orderBody: {
    marginBottom: 12,
  },
  orderDetails: {
    marginBottom: 16,
    gap: 8,
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  detailText: {
    fontSize: 14,
    color: colors.gray700,
    flex: 1,
  },
  orderActions: {
    flexDirection: "row",
    gap: 12,
  },
  rejectButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.error,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 8,
  },
  rejectButtonText: {
    color: colors.error,
    fontSize: 14,
    fontWeight: "600",
  },
  acceptButton: {
    flex: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
    paddingVertical: 12,
    borderRadius: 12,
    gap: 8,
  },
  acceptButtonText: {
    color: colors.white,
    fontSize: 14,
    fontWeight: "600",
  },
  orderFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.gray200,
  },
  orderTime: {
    fontSize: 12,
    color: colors.gray500,
  },
  paymentBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.info,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    gap: 4,
  },
  paymentText: {
    fontSize: 10,
    color: colors.white,
    fontWeight: "600",
  },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 40,
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: 24,
    fontWeight: "bold",
    color: colors.gray700,
    marginTop: 16,
    marginBottom: 8,
  },
  emptyMessage: {
    fontSize: 16,
    color: colors.gray500,
    textAlign: "center",
    lineHeight: 24,
    marginBottom: 24,
  },
  goOnlineButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  goOnlineText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: "bold",
  },
  mapPreviewContainer: {
    paddingHorizontal: 20,
    paddingBottom: 30,
  },
  mapTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: colors.gray800,
    marginBottom: 12,
  },
  mapPreview: {
    backgroundColor: colors.white,
    borderRadius: 16,
    overflow: "hidden",
  },
  mapPlaceholder: {
    height: 150,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.gray100,
  },
  mapPlaceholderText: {
    marginTop: 8,
    fontSize: 14,
    color: colors.gray500,
  },
  mapStats: {
    padding: 16,
    gap: 8,
  },
  mapStat: {
    fontSize: 14,
    color: colors.gray700,
  },
  footer: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.white,
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: colors.gray200,
    shadowColor: colors.shadow,
    shadowOffset: {
      width: 0,
      height: -2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 8,
  },
  acceptAllButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.success,
    paddingVertical: 16,
    borderRadius: 12,
    gap: 8,
  },
  acceptAllText: {
    fontSize: 16,
    fontWeight: "bold",
    color: colors.white,
  },
  loadingContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: colors.gray600,
  },
});

export default AvailableOrdersScreen;
