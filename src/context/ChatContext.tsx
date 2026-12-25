import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import { useApp } from './AppContext';
import { auth } from '../lib/firebase';
import type {
  AppNotification,
  ChatBan,
  ChatMasterReadCursor,
  ChatMessage,
  ChatThread,
} from '../types/domain';
import {
  buildChatWsUrl,
  createChatBanApi,
  deleteChatMessageApi,
  editChatMessageApi,
  fetchChatBootstrap,
  liftChatBanApi,
  markChatThreadRead,
  markPersonalNoticeReadApi,
  pinChatMessageApi,
  sendChatMessageApi,
  sendPersonalNoticeApi,
} from '../services/chatClient';
import {
  detectNewChatAlertsFromBootstrap,
  getActiveChatBanForMaster,
  isChatMessageAuthor,
  mergeChatMessageList,
  upsertMasterReadCursorList,
} from '../utils/chatLogic';
import {
  PUSH_BROADCAST_CHANNEL_NAME,
  PushEventDeduplicator,
  getPushPermissionState,
  isCurrentBrowserIosNonStandalone,
  isPushNotificationSupported,
  playNotificationSound,
  prefetchVapidPublicKey,
  setupGlobalAudioUnlock,
  subscribeToPushFromUserClick,
  syncAppIconBadge,
  triggerDelayedTestPush,
  unlockAudioContext,
  unsubscribeCurrentDevicePush,
  verifyAndHealPushSubscription,
  type PushIdentity,
} from '../utils/pushNotifications';

export interface IncomingChatAlert {
  id: string;
  kind: 'message' | 'notice';
  title: string;
  body: string;
  threadId?: string;
}

interface ChatContextValue {
  isLoading: boolean;
  error: string | null;
  wsConnected: boolean;
  threads: ChatThread[];
  messages: ChatMessage[];
  bans: ChatBan[];
  personalNotices: AppNotification[];
  masterReadCursors: ChatMasterReadCursor[];
  onlineMasterIds: string[];
  masterLastSeen: Record<string, string>;
  activeThreadId: string | null;
  setActiveThreadId: (threadId: string | null) => void;
  setChatPanelOpen: (open: boolean) => void;
  unreadMessagesCount: number;
  unreadNoticesCount: number;
  totalUnreadCount: number;
  activeMasterBan: ChatBan | null;
  pushSupported: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  pushEnabled: boolean;
  isIosNonStandalone: boolean;
  togglePushNotifications: () => Promise<{ ok: boolean; message?: string }>;
  sendTestPush: (delaySeconds?: number) => Promise<{ ok: boolean; scheduledInSeconds?: number; error?: string }>;
  incomingAlert: IncomingChatAlert | null;
  dismissIncomingAlert: () => void;
  requestedThreadId: string | null;
  requestOpenThread: (threadId: string | null) => void;
  openDirectChatWithMaster: (masterId: string) => void;
  refreshChat: () => Promise<void>;
  sendMessage: (params: {
    threadId: string;
    body: string;
    replyToMessageId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  editMessage: (params: {
    messageId: string;
    body: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  deleteMessage: (messageId: string) => Promise<{ ok: boolean; error?: string }>;
  pinMessage: (params: {
    messageId: string;
    pinned: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  banMasterInChat: (params: {
    masterId: string;
    reason: string;
    durationMinutes: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  liftChatBan: (banId: string) => Promise<{ ok: boolean; error?: string }>;
  sendPersonalNotice: (params: {
    masterId?: string;
    broadcastAll?: boolean;
    title: string;
    message: string;
  }) => Promise<{ ok: boolean; count?: number; error?: string }>;
  markNoticeRead: (noticeId: string) => Promise<void>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export const ChatProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    isLoading: isAppLoading,
    role,
    needsRoleSelection,
    isAdminAuthenticated,
    isMasterAuthenticated,
    activeMaster,
    appExtraBadgeCount,
  } = useApp();

  const chatViewer = useMemo<
    | { role: 'admin'; viewerKey: 'admin'; userId?: string | null; email?: string | null }
    | { role: 'master'; masterId: string; viewerKey: string; userId: string; email?: string | null }
    | null
  >(() => {
    if (isAppLoading || needsRoleSelection) return null;
    if (role === 'admin' && isAdminAuthenticated) {
      const storedAdminEmail =
        typeof window !== 'undefined'
          ? (window.localStorage.getItem('santeh_admin_email') || '').trim().toLowerCase() || null
          : null;
      return { role: 'admin', viewerKey: 'admin', userId: 'admin', email: storedAdminEmail };
    }
    if (role === 'master' && isMasterAuthenticated && activeMaster?.id) {
      return {
        role: 'master',
        masterId: activeMaster.id,
        viewerKey: `master:${activeMaster.id}`,
        userId: activeMaster.id,
        email: activeMaster.email ?? null,
      };
    }
    return null;
  }, [
    isAppLoading,
    role,
    needsRoleSelection,
    isAdminAuthenticated,
    isMasterAuthenticated,
    activeMaster?.id,
    activeMaster?.email,
  ]);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [bans, setBans] = useState<ChatBan[]>([]);
  const [personalNotices, setPersonalNotices] = useState<AppNotification[]>([]);
  const [masterReadCursors, setMasterReadCursors] = useState<ChatMasterReadCursor[]>([]);
  const [onlineMasterIds, setOnlineMasterIds] = useState<string[]>([]);
  const [masterLastSeen, setMasterLastSeen] = useState<Record<string, string>>({});
  const [activeThreadId, setActiveThreadIdState] = useState<string | null>(null);
  const [chatPanelOpen, setChatPanelOpenState] = useState(false);
  const [requestedThreadId, setRequestedThreadId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const openThread = params.get('openThread');
    return openThread ? openThread.trim() : null;
  });
  const [incomingAlert, setIncomingAlert] = useState<IncomingChatAlert | null>(null);

  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getPushPermissionState()
  );
  const [pushEnabled, setPushEnabledState] = useState<boolean>(false);
  const [isIosNonStandalone] = useState<boolean>(() => isCurrentBrowserIosNonStandalone());

  const viewerRef = useRef(chatViewer);
  viewerRef.current = chatViewer;
  const activeThreadIdRef = useRef(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const chatPanelOpenRef = useRef(chatPanelOpen);
  chatPanelOpenRef.current = chatPanelOpen;
  const pendingOpenThreadRef = useRef<string | null>(requestedThreadId);
  const eventDedupRef = useRef<PushEventDeduplicator>(new PushEventDeduplicator(20_000));
  const knownMessageIdsRef = useRef<Set<string> | null>(null);
  const knownNoticeIdsRef = useRef<Set<string> | null>(null);
  const knownChatScopeRef = useRef<string>('');
  const wsConnectedRef = useRef(false);
  wsConnectedRef.current = wsConnected;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.has('openThread')) {
      url.searchParams.delete('openThread');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  }, []);

  const markThreadAsReadLocallyAndRemote = useCallback(async (threadId: string) => {
    const v = viewerRef.current;
    if (!v || !threadId) return;
    setThreads((prev) =>
      prev.map((t) => (t.id === threadId ? { ...t, unreadCount: 0 } : t))
    );
    try {
      await markChatThreadRead({
        threadId,
        role: v.role,
        masterId: v.role === 'master' ? v.masterId : undefined,
      });
    } catch {
      // Non-fatal
    }
  }, []);

  const refreshChat = useCallback(async () => {
    const v = viewerRef.current;
    if (!v) return;
    setIsLoading((prev) => (threads.length === 0 ? true : prev));
    try {
      const data = await fetchChatBootstrap({
        role: v.role,
        masterId: v.role === 'master' ? v.masterId : undefined,
      });

      if (knownChatScopeRef.current !== v.viewerKey) {
        knownChatScopeRef.current = v.viewerKey;
        knownMessageIdsRef.current = null;
        knownNoticeIdsRef.current = null;
      }

      if (knownMessageIdsRef.current === null || knownNoticeIdsRef.current === null) {
        knownMessageIdsRef.current = new Set(data.messages.map((m) => m.id));
        knownNoticeIdsRef.current = new Set(data.personalNotices.map((n) => n.id));
      } else {
        const detected = detectNewChatAlertsFromBootstrap({
          actor:
            v.role === 'admin'
              ? { role: 'admin' }
              : { role: 'master', masterId: v.masterId },
          threads: data.threads,
          messages: data.messages,
          personalNotices: data.personalNotices,
          knownMessageIds: knownMessageIdsRef.current,
          knownNoticeIds: knownNoticeIdsRef.current,
          activeThreadId: activeThreadIdRef.current,
          isChatVisible: chatPanelOpenRef.current && !document.hidden,
        });

        for (const msg of data.messages) {
          knownMessageIdsRef.current.add(msg.id);
        }
        for (const notice of data.personalNotices) {
          knownNoticeIdsRef.current.add(notice.id);
        }

        if (detected.latestAlert && eventDedupRef.current.shouldProcess(detected.latestAlert.id)) {
          playNotificationSound(detected.latestAlert.id);
          setIncomingAlert(detected.latestAlert);
        }
      }

      const pending = pendingOpenThreadRef.current;
      let resolvedPendingId: string | null = null;
      if (pending) {
        if (pending.startsWith('__direct_master__:')) {
          const targetMasterId = pending.slice('__direct_master__:'.length);
          const matchedDirect = data.threads.find(
            (t) => t.type === 'direct_admin' && t.masterId === targetMasterId
          );
          if (matchedDirect) {
            resolvedPendingId = matchedDirect.id;
            pendingOpenThreadRef.current = null;
          }
        } else if (pending !== '__open_chat__') {
          const matchedThread = data.threads.find((t) => t.id === pending);
          if (matchedThread) {
            resolvedPendingId = matchedThread.id;
            pendingOpenThreadRef.current = null;
          }
        }
      }

      const nextThreads =
        resolvedPendingId && chatPanelOpenRef.current
          ? data.threads.map((t) => (t.id === resolvedPendingId ? { ...t, unreadCount: 0 } : t))
          : data.threads;

      setThreads(nextThreads);
      setMessages(data.messages);
      setBans(data.bans);
      setPersonalNotices(data.personalNotices);
      if (v.role === 'admin') {
        setMasterReadCursors(data.masterReadCursors ?? []);
        if (Array.isArray(data.onlineMasterIds)) {
          setOnlineMasterIds(data.onlineMasterIds);
        }
        if (data.masterLastSeen && typeof data.masterLastSeen === 'object') {
          setMasterLastSeen(data.masterLastSeen);
        }
      } else {
        setMasterReadCursors([]);
        setOnlineMasterIds([]);
        setMasterLastSeen({});
      }
      setError(null);
      const nextActiveId =
        resolvedPendingId ||
        (activeThreadIdRef.current && data.threads.some((t) => t.id === activeThreadIdRef.current)
          ? activeThreadIdRef.current
          : data.threads[0]?.id ?? null);
      setActiveThreadIdState(nextActiveId);
      if (nextActiveId && chatPanelOpenRef.current && !document.hidden) {
        void markThreadAsReadLocallyAndRemote(nextActiveId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка загрузки чата');
    } finally {
      setIsLoading(false);
    }
  }, [threads.length, markThreadAsReadLocallyAndRemote]);

  const setActiveThreadId = useCallback(
    (threadId: string | null) => {
      setActiveThreadIdState(threadId);
      if (threadId && chatPanelOpenRef.current) {
        void markThreadAsReadLocallyAndRemote(threadId);
      }
    },
    [markThreadAsReadLocallyAndRemote]
  );

  const setChatPanelOpen = useCallback(
    (open: boolean) => {
      setChatPanelOpenState(open);
      chatPanelOpenRef.current = open;
      if (open && activeThreadIdRef.current) {
        void markThreadAsReadLocallyAndRemote(activeThreadIdRef.current);
      }
    },
    [markThreadAsReadLocallyAndRemote]
  );

  const requestOpenThread = useCallback(
    (threadId: string | null) => {
      if (threadId && threadId !== '__open_chat__') {
        pendingOpenThreadRef.current = threadId;
      }
      if (
        threadId &&
        threadId !== '__open_chat__' &&
        !threadId.startsWith('__direct_master__:')
      ) {
        setActiveThreadIdState(threadId);
        void markThreadAsReadLocallyAndRemote(threadId);
      }
      setRequestedThreadId(threadId);
    },
    [markThreadAsReadLocallyAndRemote]
  );

  const openDirectChatWithMaster = useCallback(
    (masterId: string) => {
      const target = threads.find(
        (t) => t.type === 'direct_admin' && t.masterId === masterId
      );
      if (target) {
        requestOpenThread(target.id);
      } else {
        requestOpenThread('__direct_master__:' + masterId);
      }
    },
    [threads, requestOpenThread]
  );

  // Sync requested direct master thread once threads finish loading
  useEffect(() => {
    if (!requestedThreadId || !requestedThreadId.startsWith('__direct_master__:')) return;
    const masterId = requestedThreadId.slice('__direct_master__:'.length);
    const target = threads.find((t) => t.type === 'direct_admin' && t.masterId === masterId);
    if (target) {
      setActiveThreadIdState(target.id);
      setRequestedThreadId(target.id);
    }
  }, [requestedThreadId, threads]);

  // Listen to Service Worker notification clicks / BroadcastChannel / custom window focus events / push messages
  useEffect(() => {
    setupGlobalAudioUnlock();

    const onCustomOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<{ threadId?: string }>).detail;
      if (detail?.threadId) {
        requestOpenThread(detail.threadId);
      }
    };
    window.addEventListener('santeh-open-chat-thread', onCustomOpen);

    const handleSwOrBroadcastPayload = (data: {
      type?: string;
      threadId?: string | null;
      payload?: { eventId?: string; messageId?: string; threadId?: string | null };
    }) => {
      if (!data) return;
      if (data.type === 'CHAT_NOTIFICATION_CLICK' && data.threadId) {
        requestOpenThread(String(data.threadId));
      } else if (data.type === 'PUSH_NOTIFICATION_RECEIVED') {
        const dedupId = data.payload?.messageId || data.payload?.eventId;
        if (eventDedupRef.current.shouldProcess(dedupId)) {
          playNotificationSound(dedupId);
          void refreshChat();
        }
      }
    };

    const onSwMessage = (ev: MessageEvent) => {
      handleSwOrBroadcastPayload(ev.data);
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel(PUSH_BROADCAST_CHANNEL_NAME);
        bc.onmessage = (ev) => {
          handleSwOrBroadcastPayload(ev.data);
        };
      }
    } catch {
      bc = null;
    }

    return () => {
      window.removeEventListener('santeh-open-chat-thread', onCustomOpen);
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
      bc?.close();
    };
  }, [requestOpenThread, refreshChat]);

  // Initial load + WebSocket subscription with exponential backoff reconnect
  useEffect(() => {
    if (!chatViewer) {
      knownChatScopeRef.current = '';
      knownMessageIdsRef.current = null;
      knownNoticeIdsRef.current = null;
      setThreads([]);
      setMessages([]);
      setBans([]);
      setPersonalNotices([]);
      setMasterReadCursors([]);
      setOnlineMasterIds([]);
      setMasterLastSeen({});
      setWsConnected(false);
      return;
    }

    if (knownChatScopeRef.current !== chatViewer.viewerKey) {
      knownChatScopeRef.current = chatViewer.viewerKey;
      knownMessageIdsRef.current = null;
      knownNoticeIdsRef.current = null;
    }

    const pushIdentity: PushIdentity = {
      viewerKey: chatViewer.viewerKey,
      userId: chatViewer.userId,
      email: chatViewer.email,
    };

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let reconnectAttempt = 0;

    void refreshChat();
    void prefetchVapidPublicKey();
    void verifyAndHealPushSubscription(pushIdentity).then((verified) => {
      if (!disposed) {
        setPushPermission(getPushPermissionState());
        setPushEnabledState(verified);
      }
    });

    const connectWs = async () => {
      if (disposed) return;
      const url = await buildChatWsUrl({
        role: chatViewer.role,
        masterId: chatViewer.role === 'master' ? chatViewer.masterId : undefined,
      });
      if (!url || disposed) return;

      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        reconnectAttempt = 0;
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const data = JSON.parse(String(event.data || '{}')) as
            | { type: 'chat:connected' }
            | {
                type: 'chat:message_created' | 'chat:message_updated' | 'chat:message_deleted';
                threadType: 'general' | 'direct_admin';
                threadMasterId?: string;
                message: ChatMessage;
              }
            | { type: 'chat:ban_updated'; masterId: string; ban: ChatBan }
            | { type: 'chat:notice_created'; targetMasterId?: string; notification: AppNotification }
            | { type: 'chat:notice_read'; notificationId: string }
            | { type: 'chat:thread_read'; threadId: string; masterId: string; lastReadAt: string }
            | {
                type: 'chat:presence_updated';
                onlineMasterIds: string[];
                masterLastSeen?: Record<string, string>;
              }
            | { type: 'exchange:orders_changed'; reason?: string; orderId?: string };

          if (data.type === 'chat:connected') {
            return;
          }

          if (data.type === 'exchange:orders_changed') {
            window.dispatchEvent(
              new CustomEvent('santeh-exchange-orders-changed', { detail: data })
            );
            return;
          }

          if (data.type === 'chat:message_created') {
            const msg = data.message;
            knownMessageIdsRef.current?.add(msg.id);
            setMessages((prev) => mergeChatMessageList(prev, msg));
            const currentViewer = viewerRef.current;
            const actorObj =
              currentViewer?.role === 'admin'
                ? ({ role: 'admin' } as const)
                : ({ role: 'master', masterId: currentViewer?.masterId } as const);
            const fromSelf = isChatMessageAuthor(actorObj, msg);
            const isViewingThread =
              chatPanelOpenRef.current &&
              activeThreadIdRef.current === msg.threadId &&
              !document.hidden;

            setThreads((prev) =>
              prev
                .map((t) => {
                  if (t.id !== msg.threadId) return t;
                  return {
                    ...t,
                    lastMessageAt: msg.createdAt,
                    lastMessagePreview: `${msg.senderName}: ${msg.body.slice(0, 72)}`,
                    unreadCount:
                      fromSelf || isViewingThread ? t.unreadCount : t.unreadCount + 1,
                  };
                })
                .sort((a, b) => {
                  if (a.type === 'general' && b.type !== 'general') return -1;
                  if (b.type === 'general' && a.type !== 'general') return 1;
                  const tA = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
                  const tB = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
                  if (tA !== tB) return tB - tA;
                  return a.title.localeCompare(b.title, 'ru');
                })
            );

            if (isViewingThread && !fromSelf) {
              void markThreadAsReadLocallyAndRemote(msg.threadId);
            }

            if (!fromSelf) {
              const title =
                data.threadType === 'direct_admin'
                  ? `Личный чат · ${msg.senderName}`
                  : `Общий чат · ${msg.senderName}`;
              if (eventDedupRef.current.shouldProcess(msg.id)) {
                playNotificationSound(msg.id);
              }
              if (!isViewingThread) {
                setIncomingAlert({
                  id: msg.id,
                  kind: 'message',
                  title,
                  body: msg.body,
                  threadId: msg.threadId,
                });
              }
            }
          } else if (
            data.type === 'chat:message_updated' ||
            data.type === 'chat:message_deleted'
          ) {
            const msg = data.message;
            setMessages((prev) => mergeChatMessageList(prev, msg));
          } else if (data.type === 'chat:ban_updated') {
            const ban = data.ban;
            setBans((prev) => {
              const idx = prev.findIndex((b) => b.id === ban.id);
              if (idx >= 0) {
                return prev.map((b, i) => (i === idx ? ban : b));
              }
              return [ban, ...prev];
            });
          } else if (data.type === 'chat:notice_created') {
            const notif = data.notification;
            knownNoticeIdsRef.current?.add(notif.id);
            setPersonalNotices((prev) => {
              if (prev.some((n) => n.id === notif.id)) return prev;
              return [notif, ...prev];
            });
            if (viewerRef.current?.role === 'master') {
              if (eventDedupRef.current.shouldProcess(notif.id)) {
                playNotificationSound(notif.id);
              }
              setIncomingAlert({
                id: notif.id,
                kind: 'notice',
                title: notif.title,
                body: notif.message,
              });
            }
          } else if (data.type === 'chat:notice_read') {
            setPersonalNotices((prev) =>
              prev.map((n) => (n.id === data.notificationId ? { ...n, isRead: true } : n))
            );
          } else if (data.type === 'chat:thread_read') {
            if (viewerRef.current?.role === 'admin' && data.threadId && data.masterId && data.lastReadAt) {
              setMasterReadCursors((prev) =>
                upsertMasterReadCursorList(prev, {
                  threadId: data.threadId,
                  masterId: data.masterId,
                  lastReadAt: data.lastReadAt,
                })
              );
            }
          } else if (data.type === 'chat:presence_updated') {
            if (viewerRef.current?.role === 'admin') {
              setOnlineMasterIds(Array.isArray(data.onlineMasterIds) ? data.onlineMasterIds : []);
              if (data.masterLastSeen && typeof data.masterLastSeen === 'object') {
                setMasterLastSeen(data.masterLastSeen);
              }
            }
          }
        } catch {
          // Ignore malformed WS payload
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsConnected(false);
        scheduleReconnect();
      };

      ws.onerror = () => {
        // Error handler triggers close
      };
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      const delay = Math.min(15_000, 1500 * Math.pow(2, reconnectAttempt));
      reconnectAttempt += 1;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!disposed) {
          void refreshChat();
          void connectWs();
        }
      }, delay);
    };

    void connectWs();

    // Safety polling fallback: ensures chat messages & admin notices still trigger sound/toast if WS drops
    const fallbackPollTimer = window.setInterval(() => {
      if (!disposed && document.visibilityState === 'visible') {
        void refreshChat();
      }
    }, wsConnectedRef.current ? 12_000 : 5_000);

    const unsubscribeAuthToken =
      chatViewer.role === 'admin'
        ? onIdTokenChanged(auth, (fbUser) => {
            if (!disposed && fbUser && (!ws || ws.readyState !== WebSocket.OPEN)) {
              void connectWs();
            }
          })
        : () => {};

    const onVisibilityOrWake = () => {
      if (document.visibilityState === 'visible' && !disposed) {
        setPushPermission(getPushPermissionState());
        void refreshChat();
        if (chatPanelOpenRef.current && activeThreadIdRef.current) {
          void markThreadAsReadLocallyAndRemote(activeThreadIdRef.current);
        }
        void verifyAndHealPushSubscription(pushIdentity).then((verified) => {
          if (!disposed) {
            setPushEnabledState(verified);
          }
        });
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          void connectWs();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityOrWake);
    window.addEventListener('focus', onVisibilityOrWake);
    window.addEventListener('online', onVisibilityOrWake);

    return () => {
      disposed = true;
      window.clearInterval(fallbackPollTimer);
      unsubscribeAuthToken();
      document.removeEventListener('visibilitychange', onVisibilityOrWake);
      window.removeEventListener('focus', onVisibilityOrWake);
      window.removeEventListener('online', onVisibilityOrWake);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.close();
      }
      setWsConnected(false);
    };
  }, [chatViewer?.role, chatViewer?.role === 'master' ? chatViewer.masterId : '']);

  const togglePushNotifications = useCallback(async () => {
    const v = viewerRef.current;
    if (!v) {
      return {
        ok: false,
        message: 'Авторизуйтесь как мастер или администратор для настройки уведомлений',
      };
    }
    if (!isPushNotificationSupported()) {
      return {
        ok: false,
        message: isIosNonStandalone
          ? 'На iPhone/iPad добавьте сайт на экран «Домой» (Поделиться → На экран «Домой»), чтобы включить уведомления на заблокированном экране.'
          : 'Браузер не поддерживает push-уведомления',
      };
    }
    if (pushEnabled) {
      await unsubscribeCurrentDevicePush(v.viewerKey);
      setPushEnabledState(false);
      return { ok: true, message: 'Push-уведомления на этом устройстве отключены' };
    }
    const res = await subscribeToPushFromUserClick({
      viewerKey: v.viewerKey,
      userId: v.userId,
      email: v.email,
    });
    setPushPermission(res.permission);
    if (res.ok) {
      setPushEnabledState(true);
      return { ok: true, message: 'Push-уведомления включены (с пробуждением экрана)' };
    }
    setPushEnabledState(false);
    return {
      ok: false,
      message: res.error || 'Не удалось включить push-уведомления',
    };
  }, [pushEnabled, isIosNonStandalone]);

  const sendTestPush = useCallback(async (delaySeconds = 5) => {
    const v = viewerRef.current;
    if (!v) {
      return { ok: false, error: 'Авторизуйтесь для проверки уведомлений' };
    }
    await unlockAudioContext();
    if (getPushPermissionState() === 'granted') {
      const healed = await verifyAndHealPushSubscription({
        viewerKey: v.viewerKey,
        userId: v.userId,
        email: v.email,
      });
      setPushEnabledState(healed);
    }
    return triggerDelayedTestPush({ viewerKey: v.viewerKey, delaySeconds });
  }, []);

  const sendMessage = useCallback(
    async (params: { threadId: string; body: string; replyToMessageId?: string }) => {
      const v = viewerRef.current;
      if (!v) return { ok: false, error: 'Авторизуйтесь для отправки сообщения' };
      try {
        const created = await sendChatMessageApi({
          threadId: params.threadId,
          body: params.body,
          replyToMessageId: params.replyToMessageId,
          senderRole: v.role,
          masterId: v.role === 'master' ? v.masterId : undefined,
        });
        setMessages((prev) => mergeChatMessageList(prev, created));
        setThreads((prev) =>
          prev.map((t) =>
            t.id === created.threadId
              ? {
                  ...t,
                  lastMessageAt: created.createdAt,
                  lastMessagePreview: `${created.senderName}: ${created.body.slice(0, 72)}`,
                  unreadCount: 0,
                }
              : t
          )
        );
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Ошибка отправки сообщения',
        };
      }
    },
    []
  );

  const editMessage = useCallback(async (params: { messageId: string; body: string }) => {
    const v = viewerRef.current;
    if (!v) return { ok: false, error: 'Необходима авторизация' };
    try {
      const updated = await editChatMessageApi({
        messageId: params.messageId,
        body: params.body,
        senderRole: v.role,
        masterId: v.role === 'master' ? v.masterId : undefined,
      });
      setMessages((prev) => mergeChatMessageList(prev, updated));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка редактирования сообщения',
      };
    }
  }, []);

  const deleteMessage = useCallback(async (messageId: string) => {
    const v = viewerRef.current;
    if (!v) return { ok: false, error: 'Необходима авторизация' };
    try {
      const updated = await deleteChatMessageApi({
        messageId,
        senderRole: v.role,
        masterId: v.role === 'master' ? v.masterId : undefined,
      });
      setMessages((prev) => mergeChatMessageList(prev, updated));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка удаления сообщения',
      };
    }
  }, []);

  const pinMessage = useCallback(async (params: { messageId: string; pinned: boolean }) => {
    try {
      const updated = await pinChatMessageApi(params);
      setMessages((prev) => mergeChatMessageList(prev, updated));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка закрепления сообщения',
      };
    }
  }, []);

  const banMasterInChat = useCallback(
    async (params: { masterId: string; reason: string; durationMinutes: number }) => {
      try {
        const res = await createChatBanApi(params);
        setBans((prev) => [
          res.ban,
          ...prev.map((b) =>
            b.masterId === params.masterId && !b.liftedAt
              ? { ...b, liftedAt: new Date().toISOString() }
              : b
          ),
        ]);
        if (res.notification) {
          setPersonalNotices((prev) =>
            prev.some((n) => n.id === res.notification.id) ? prev : [res.notification, ...prev]
          );
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Ошибка блокировки в чате',
        };
      }
    },
    []
  );

  const liftChatBan = useCallback(async (banId: string) => {
    try {
      const updated = await liftChatBanApi(banId);
      setBans((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Ошибка снятия блокировки',
      };
    }
  }, []);

  const sendPersonalNotice = useCallback(
    async (params: {
      masterId?: string;
      broadcastAll?: boolean;
      title: string;
      message: string;
    }) => {
      try {
        const created = await sendPersonalNoticeApi(params);
        setPersonalNotices((prev) => {
          const existingIds = new Set(prev.map((n) => n.id));
          const fresh = created.filter((n) => !existingIds.has(n.id));
          return [...fresh, ...prev];
        });
        return { ok: true, count: created.length };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Ошибка отправки уведомления',
        };
      }
    },
    []
  );

  const markNoticeRead = useCallback(async (noticeId: string) => {
    const v = viewerRef.current;
    if (!v) return;
    setPersonalNotices((prev) =>
      prev.map((n) => (n.id === noticeId ? { ...n, isRead: true } : n))
    );
    try {
      await markPersonalNoticeReadApi({
        noticeId,
        role: v.role,
        masterId: v.role === 'master' ? v.masterId : undefined,
      });
    } catch {
      // Non-fatal
    }
  }, []);

  const unreadMessagesCount = useMemo(
    () => threads.reduce((sum, t) => sum + t.unreadCount, 0),
    [threads]
  );

  const unreadNoticesCount = useMemo(() => {
    if (chatViewer?.role !== 'master') return 0;
    return personalNotices.filter(
      (n) => !n.isRead && n.targetMasterId === chatViewer.masterId
    ).length;
  }, [personalNotices, chatViewer]);

  const totalUnreadCount = unreadMessagesCount + unreadNoticesCount;

  useEffect(() => {
    if (!chatViewer) return;
    void syncAppIconBadge(totalUnreadCount + appExtraBadgeCount);
  }, [chatViewer, totalUnreadCount, appExtraBadgeCount]);

  const activeMasterBan = useMemo(() => {
    if (chatViewer?.role !== 'master') return null;
    return getActiveChatBanForMaster(bans, chatViewer.masterId);
  }, [bans, chatViewer]);

  const value: ChatContextValue = {
    isLoading,
    error,
    wsConnected,
    threads,
    messages,
    bans,
    personalNotices,
    masterReadCursors,
    onlineMasterIds,
    masterLastSeen,
    activeThreadId,
    setActiveThreadId,
    setChatPanelOpen,
    unreadMessagesCount,
    unreadNoticesCount,
    totalUnreadCount,
    activeMasterBan,
    pushSupported: isPushNotificationSupported(),
    pushPermission,
    pushEnabled,
    isIosNonStandalone,
    togglePushNotifications,
    sendTestPush,
    incomingAlert,
    dismissIncomingAlert: () => setIncomingAlert(null),
    requestedThreadId,
    requestOpenThread,
    openDirectChatWithMaster,
    refreshChat,
    sendMessage,
    editMessage,
    deleteMessage,
    pinMessage,
    banMasterInChat,
    liftChatBan,
    sendPersonalNotice,
    markNoticeRead,
  };

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
};

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error('useChat must be used inside ChatProvider');
  }
  return ctx;
}
