import { useEffect } from 'react';
import { useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { routeForNotificationData } from '../services/pushNotifications';

/**
 * Opens the right screen when a notification is tapped, whether the app was closed, in the
 * background or already open. Call it once, inside the signed-in area's layout, so the screens it
 * navigates to always exist. Until `ready` (session restored) the tap simply waits; it is then
 * cleared, so one tap navigates once and is never replayed the next time the app opens.
 */
export function useNotificationTap(ready: boolean) {
  const router   = useRouter();
  const response = Notifications.useLastNotificationResponse();
  const onTabs   = (useSegments() as string[]).includes('(tabs)');

  useEffect(() => {
    if (!ready || !response) return;
    const route = routeForNotificationData(response.notification.request.content.data as any);
    Notifications.clearLastNotificationResponse();
    // Next tick: lets the navigators finish mounting on a cold start. Deliberately not cancelled on
    // cleanup, because clearing the response above re-runs this effect straight away.
    setTimeout(() => {
      if (route) {
        // withAnchor puts the module's home screen underneath, so Back works from the opened record.
        router.push(route as any, { withAnchor: true });
      } else if (onTabs) {
        router.navigate('/notifications' as any);
      } else {
        router.dismissTo('/notifications' as any);
      }
    }, 0);
  }, [ready, response, onTabs, router]);
}
