package io.menuplus.pos;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.content.SharedPreferences;
import android.webkit.CookieManager;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/**
 * Keeps the app (and its WebView) running when the screen is off or another app is open,
 * so new orders still arrive and print by themselves. Shows a small permanent notification.
 */
public class KeepAliveService extends Service {
    static final String CH_RUN = "mp_running";
    static final String CH_ORDERS = "mp_orders";
    private PowerManager.WakeLock wake;
    private Thread watcher;
    private volatile boolean running = true;
    /** True while MainActivity exists: its page prints by itself, so the watcher only notifies when it's gone. */
    static volatile boolean pageAlive = false;

    static void saveWatch(Context c, String origin, String rid) {
        c.getSharedPreferences("watch", MODE_PRIVATE).edit().putString("origin", origin).putString("rid", rid).apply();
    }

    static void start(Context c) {
        Intent i = new Intent(c, KeepAliveService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
            else c.startService(i);
        } catch (Throwable ignored) {
        }
    }

    static void ensureChannels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel run = new NotificationChannel(CH_RUN, "تشغيل منيو بلس", NotificationManager.IMPORTANCE_LOW);
        run.setShowBadge(false);
        nm.createNotificationChannel(run);
        NotificationChannel ord = new NotificationChannel(CH_ORDERS, "الطلبات الجديدة", NotificationManager.IMPORTANCE_HIGH);
        ord.enableVibration(true);
        nm.createNotificationChannel(ord);
    }

    static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getActivity(c, 0, i, flags);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels(this);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH_RUN) : new Notification.Builder(this);
        b.setContentTitle("منيو بلس شغّال")
                .setContentText("يستقبل الطلبات ويطبعها تلقائياً")
                .setSmallIcon(R.mipmap.ic_launcher)
                .setOngoing(true)
                .setContentIntent(openApp(this));
        Notification n = b.build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, n);
        if (wake == null) {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "menuplus:orders");
                wake.setReferenceCounted(false);
                wake.acquire();
            }
        }
        if (watcher == null) {
            watcher = new Thread(this::watchLoop, "mp-watch");
            watcher.start();
        }
        return START_STICKY;
    }

    /** Closed app (swiped away): check for new orders every 8 s and bring the app up to print them. */
    private void watchLoop() {
        Set<String> seen = null;
        while (running) {
            try {
                SharedPreferences sp = getSharedPreferences("watch", MODE_PRIVATE);
                String origin = sp.getString("origin", "");
                String rid = sp.getString("rid", "");
                if (!origin.isEmpty() && !rid.isEmpty()) {
                    JSONObject recs = fetchOrders(origin, rid);
                    if (recs != null) {
                        Set<String> open = new HashSet<>();
                        String lastName = "";
                        Iterator<String> it = recs.keys();
                        while (it.hasNext()) {
                            String k = it.next();
                            JSONObject o = recs.optJSONObject(k);
                            if (o == null) continue;
                            String st = o.optString("st", o.optString("status", "new")).toLowerCase();
                            if (st.equals("completed") || st.equals("cancelled") || st.equals("canceled") || st.equals("rejected")) continue;
                            open.add(k);
                            if (seen != null && !seen.contains(k)) {
                                JSONObject cu = o.optJSONObject("cu");
                                lastName = cu != null ? cu.optString("n", "") : "";
                            }
                        }
                        if (seen != null) {
                            int fresh = 0;
                            for (String k : open) if (!seen.contains(k)) fresh++;
                            if (fresh > 0 && !pageAlive) wakeAppForOrders(fresh, lastName);
                            seen.addAll(open);
                        } else {
                            seen = new HashSet<>(open);
                        }
                    }
                }
            } catch (Throwable ignored) {
            }
            try {
                Thread.sleep(8000);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    private JSONObject fetchOrders(String origin, String rid) {
        HttpURLConnection con = null;
        try {
            URL u = new URL(origin + "/api/dashboard/orders?exact=1&limit=30&offset=0&rid=" + java.net.URLEncoder.encode(rid, "UTF-8"));
            con = (HttpURLConnection) u.openConnection();
            con.setConnectTimeout(6000);
            con.setReadTimeout(8000);
            String cookie = CookieManager.getInstance().getCookie(origin);
            if (cookie != null) con.setRequestProperty("Cookie", cookie);
            con.setRequestProperty("Accept", "application/json");
            if (con.getResponseCode() != 200) return null;
            StringBuilder sb = new StringBuilder();
            BufferedReader r = new BufferedReader(new InputStreamReader(con.getInputStream(), "UTF-8"));
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
            r.close();
            JSONObject data = new JSONObject(sb.toString());
            JSONObject recs = data.optJSONObject("records");
            return recs != null ? recs : new JSONObject();
        } catch (Throwable t) {
            return null;
        } finally {
            if (con != null) con.disconnect();
        }
    }

    /** Notification with sound + full-screen intent (opens the app on a locked/off screen), and a direct start where Android allows it. */
    private void wakeAppForOrders(int count, String name) {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                @SuppressWarnings("deprecation")
                PowerManager.WakeLock screen = pm.newWakeLock(
                        PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "menuplus:screen");
                screen.acquire(10_000);
            }
        } catch (Throwable ignored) {
        }
        try {
            PendingIntent open = openApp(this);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH_ORDERS) : new Notification.Builder(this);
            b.setContentTitle(count > 1 ? count + " طلبات جديدة" : "طلب جديد")
                    .setContentText((name.isEmpty() ? "" : name + " — ") + "اضغط حتى ينطبع")
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setAutoCancel(true)
                    .setCategory(Notification.CATEGORY_CALL)
                    .setContentIntent(open)
                    .setFullScreenIntent(open, true);
            if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_MAX).setDefaults(Notification.DEFAULT_ALL);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.notify(3, b.build());
        } catch (Throwable ignored) {
        }
        try {
            Intent i = new Intent(this, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(i);
        } catch (Throwable ignored) {
        }
    }

    /** Swiped away from recent apps: keep the service (and the order watch) going. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        pageAlive = false;
        start(getApplicationContext());
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        if (watcher != null) watcher.interrupt();
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
