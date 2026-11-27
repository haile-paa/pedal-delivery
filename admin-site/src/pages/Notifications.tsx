// admin-site/src/pages/Notifications.tsx
import React, { useCallback, useEffect, useState } from "react";
import { FiSend, FiBell, FiTruck, FiUsers } from "react-icons/fi";
import {
  notificationAPI,
  type NotificationAudience,
  type NotificationKind,
} from "../services/api";

interface Campaign {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  audience: NotificationAudience;
  area?: string;
  targeted: number;
  sent: number;
  failed: number;
  created_at: string;
}

interface Stats {
  customers: number;
  drivers: number;
  online_drivers: number;
  total: number;
}

const TITLE_MAX = 65;
const BODY_MAX = 240;

const KIND_LABEL: Record<NotificationKind, string> = {
  promotion: "Promotion / discount",
  demand: "Driver demand alert",
  announcement: "Announcement",
};

const AUDIENCE_LABEL: Record<NotificationAudience, string> = {
  customers: "All customers",
  drivers: "All drivers",
  online_drivers: "Online drivers only",
  all: "Everyone",
};

const Notifications: React.FC = () => {
  const [kind, setKind] = useState<NotificationKind>("promotion");
  const [audience, setAudience] = useState<NotificationAudience>("customers");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [area, setArea] = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [history, setHistory] = useState<Campaign[]>([]);

  const load = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([
        notificationAPI.stats(),
        notificationAPI.history(),
      ]);
      setStats(s.data);
      setHistory(h.data.notifications ?? []);
    } catch {
      setFeedback({ type: "error", text: "Could not load notification data." });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const changeKind = (next: NotificationKind) => {
    setKind(next);
    // Demand alerts only make sense for drivers.
    if (next === "demand") setAudience("drivers");
    if (next === "promotion") setAudience("customers");
  };

  const applyTemplate = (type: "discount" | "demand") => {
    if (type === "discount") {
      changeKind("promotion");
      setTitle("🔥 Today's discount");
      setBody("Order now and enjoy a special discount on your favorite meals. Today only!");
    } else {
      changeKind("demand");
      setTitle("🚀 High demand nearby");
      setBody(
        area.trim()
          ? `Many orders are coming in around ${area.trim()}. Go online now to earn more.`
          : "Many orders are coming in. Go online now to earn more.",
      );
    }
  };

  const audienceOptions: NotificationAudience[] =
    kind === "demand"
      ? ["drivers", "online_drivers"]
      : ["customers", "drivers", "online_drivers", "all"];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!title.trim() || !body.trim()) {
      setFeedback({ type: "error", text: "Title and message are required." });
      return;
    }
    if (!window.confirm(`Send to: ${AUDIENCE_LABEL[audience]}?`)) return;

    setSending(true);
    try {
      const res = await notificationAPI.send({
        kind,
        audience,
        title: title.trim(),
        body: body.trim(),
        area: area.trim() || undefined,
      });
      const c: Campaign = res.data.campaign;
      setFeedback({
        type: "success",
        text:
          c.targeted === 0
            ? "No devices are registered for that audience yet."
            : `Sent to ${c.sent} of ${c.targeted} devices.`,
      });
      setTitle("");
      setBody("");
      await load();
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data
          ?.error ?? "Could not send the notification.";
      setFeedback({ type: "error", text: message });
    } finally {
      setSending(false);
    }
  };

  const statCard = (
    label: string,
    value: number | undefined,
    icon: React.ReactNode,
  ) => (
    <div className='flex items-center gap-4 rounded-xl bg-white p-4 shadow'>
      <div className='rounded-lg bg-blue-50 p-3 text-blue-600'>{icon}</div>
      <div>
        <p className='text-sm text-gray-500'>{label}</p>
        <p className='text-2xl font-semibold'>{value ?? "–"}</p>
      </div>
    </div>
  );

  return (
    <div className='space-y-6'>
      <div>
        <h1 className='text-2xl font-bold text-gray-900'>Notifications</h1>
        <p className='text-gray-500'>
          Send push notifications to customers and drivers.
        </p>
      </div>

      <div className='grid gap-4 sm:grid-cols-3'>
        {statCard("Customer devices", stats?.customers, <FiUsers size={20} />)}
        {statCard("Driver devices", stats?.drivers, <FiTruck size={20} />)}
        {statCard("Drivers online now", stats?.online_drivers, <FiBell size={20} />)}
      </div>

      <form onSubmit={handleSend} className='space-y-4 rounded-xl bg-white p-6 shadow'>
        <div className='flex flex-wrap gap-2'>
          <button
            type='button'
            onClick={() => applyTemplate("discount")}
            className='rounded-full border px-3 py-1 text-sm hover:bg-gray-50'
          >
            Template: today's discount
          </button>
          <button
            type='button'
            onClick={() => applyTemplate("demand")}
            className='rounded-full border px-3 py-1 text-sm hover:bg-gray-50'
          >
            Template: high demand
          </button>
        </div>

        <div className='grid gap-4 sm:grid-cols-2'>
          <label className='block'>
            <span className='text-sm font-medium'>Type</span>
            <select
              value={kind}
              onChange={(e) => changeKind(e.target.value as NotificationKind)}
              className='mt-1 w-full rounded-lg border p-2'
            >
              {(Object.keys(KIND_LABEL) as NotificationKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>

          <label className='block'>
            <span className='text-sm font-medium'>Send to</span>
            <select
              value={audience}
              onChange={(e) => setAudience(e.target.value as NotificationAudience)}
              className='mt-1 w-full rounded-lg border p-2'
            >
              {audienceOptions.map((a) => (
                <option key={a} value={a}>
                  {AUDIENCE_LABEL[a]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {kind === "demand" && (
          <label className='block'>
            <span className='text-sm font-medium'>
              Area with high demand (shown to drivers)
            </span>
            <input
              value={area}
              onChange={(e) => setArea(e.target.value)}
              placeholder='e.g. Bole, Piassa, Megenagna'
              maxLength={60}
              className='mt-1 w-full rounded-lg border p-2'
            />
          </label>
        )}

        <label className='block'>
          <span className='text-sm font-medium'>
            Title ({title.length}/{TITLE_MAX})
          </span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            className='mt-1 w-full rounded-lg border p-2'
          />
        </label>

        <label className='block'>
          <span className='text-sm font-medium'>
            Message ({body.length}/{BODY_MAX})
          </span>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={BODY_MAX}
            rows={3}
            className='mt-1 w-full rounded-lg border p-2'
          />
        </label>

        {feedback && (
          <p
            className={`rounded-lg p-3 text-sm ${
              feedback.type === "success"
                ? "bg-green-50 text-green-700"
                : "bg-red-50 text-red-700"
            }`}
          >
            {feedback.text}
          </p>
        )}

        <button
          type='submit'
          disabled={sending}
          className='inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50'
        >
          <FiSend /> {sending ? "Sending..." : "Send notification"}
        </button>
      </form>

      <div className='overflow-x-auto rounded-xl bg-white shadow'>
        <table className='w-full text-left text-sm'>
          <thead className='border-b bg-gray-50 text-gray-500'>
            <tr>
              <th className='p-3'>Date</th>
              <th className='p-3'>Type</th>
              <th className='p-3'>Message</th>
              <th className='p-3'>Audience</th>
              <th className='p-3'>Delivered</th>
            </tr>
          </thead>
          <tbody>
            {history.length === 0 && (
              <tr>
                <td colSpan={5} className='p-6 text-center text-gray-400'>
                  Nothing sent yet.
                </td>
              </tr>
            )}
            {history.map((c) => (
              <tr key={c.id} className='border-b last:border-0'>
                <td className='p-3 whitespace-nowrap'>
                  {new Date(c.created_at).toLocaleString()}
                </td>
                <td className='p-3'>{KIND_LABEL[c.kind] ?? c.kind}</td>
                <td className='p-3'>
                  <p className='font-medium'>{c.title}</p>
                  <p className='text-gray-500'>{c.body}</p>
                  {c.area && <p className='text-xs text-gray-400'>Area: {c.area}</p>}
                </td>
                <td className='p-3'>{AUDIENCE_LABEL[c.audience] ?? c.audience}</td>
                <td className='p-3'>
                  {c.sent}/{c.targeted}
                  {c.failed > 0 && (
                    <span className='ml-1 text-red-500'>({c.failed} failed)</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Notifications;
