import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { decodeSessionUser, getToken, subscribe } from "@/lib/session";
import { requestGuard } from "./vault-model";

export function useVaultSearch(value: string) {
  const [search, setSearch] = useState(value.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(value.trim()), value.trim() ? 350 : 0);
    return () => window.clearTimeout(timer);
  }, [value]);
  return search;
}

// A returned promise may complete after dismissal, navigation, or a session change.
// The guard is checked before applying results and before every clipboard write.
export function useVaultAction(onSessionChange: () => void) {
  const guard = useRef(requestGuard()).current;
  const inFlight = useRef(false);
  const sessionAtOpen = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const callback = useRef(onSessionChange);
  useLayoutEffect(() => {
    callback.current = onSessionChange;
  }, [onSessionChange]);
  useLayoutEffect(() => {
    const token = getToken();
    sessionAtOpen.current = token;
    const dispose = () => {
      guard.invalidate();
      inFlight.current = false;
      sessionAtOpen.current = null;
    };
    const stop = subscribe(() => {
      if (getToken() === token) return;
      dispose();
      callback.current();
    });
    const pageHide = () => {
      dispose();
      callback.current();
    };
    window.addEventListener("pagehide", pageHide);
    return () => {
      dispose();
      stop();
      window.removeEventListener("pagehide", pageHide);
    };
  }, [guard]);

  const cancel = useCallback(() => {
    guard.invalidate();
    inFlight.current = false;
    setBusy(false);
  }, [guard]);

  function start() {
    if (inFlight.current) return null;
    const token = getToken();
    if (!token || token !== sessionAtOpen.current) return null;
    const identity = decodeSessionUser(token);
    if (!identity) return null;
    const isCurrent = guard.start(getToken);
    inFlight.current = true;
    setBusy(true);
    return {
      isCurrent: () => isCurrent() && Boolean(decodeSessionUser(token)),
      isSameIdentity() {
        const active = getToken();
        const user = active ? decodeSessionUser(active) : null;
        return user?.id === identity.id && user.tenantId === identity.tenantId;
      },
      finish() {
        if (!isCurrent()) return;
        inFlight.current = false;
        setBusy(false);
      },
    };
  }

  return { busy, isBusy: () => inFlight.current, cancel, start };
}
