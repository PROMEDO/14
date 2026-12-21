package io.menuplus.pos;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.os.PowerManager;
import android.provider.Settings;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * MenuPlus POS: one light page (menuplus.io/pos-lite) with orders + menu tabs, and a
 * JavaScript bridge `window.MenuPlusPOS` so the page prints on the built-in SUNMI printer.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://menuplus.io";
    private static final String POS_URL = HOME + "/pos-lite";
    private static final int BG = Color.parseColor("#0E1113");

    private final SunmiPrinter printer = new SunmiPrinter();
    private WebView web;
    private volatile boolean inFront = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window win = getWindow();
        win.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 21) {
            win.setStatusBarColor(BG);
            win.setNavigationBarColor(BG);
        }
        printer.bind(this);
        KeepAliveService.pageAlive = true;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            win.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        KeepAliveService.ensureChannels(this);
        KeepAliveService.start(this);
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7);
        askNoBatteryLimit();
        CookieManager.getInstance().setAcceptCookie(true);

        web = makeWebView();
        web.setBackgroundColor(BG);
        setContentView(web);

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(POS_URL);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private WebView makeWebView() {
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " MenuPlusPOS/2");
        if (Build.VERSION.SDK_INT >= 21) CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        w.addJavascriptInterface(new Bridge(), "MenuPlusPOS");
        w.setWebChromeClient(new WebChromeClient());
        // New app version installed → drop the old cached page files so the latest screen loads.
        try {
            int ver = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            android.content.SharedPreferences sp = getSharedPreferences("mp_pos", MODE_PRIVATE);
            if (sp.getInt("cache_ver", 0) != ver) {
                w.clearCache(true);
                sp.edit().putInt("cache_ver", ver).apply();
            }
        } catch (Throwable ignored) {
        }
        // Files (the app update .apk) can't be downloaded inside the WebView: hand them to the browser.
        w.setDownloadListener((url, ua, cd, mime, len) -> openInBrowser(Uri.parse(url)));
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return openOutside(req.getUrl());
            }

            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openOutside(Uri.parse(url));
            }

            /** After logging in the site moves to the dashboard: bring the user back to the light page. */
            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                super.doUpdateVisitedHistory(view, url, isReload);
                if (isPanelUrl(url)) view.post(() -> view.loadUrl(POS_URL));
            }
        });
        return w;
    }

    private static boolean isOurs(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        return (scheme.equals("https") || scheme.equals("http"))
                && (host.equals("menuplus.io") || host.endsWith(".menuplus.io"));
    }

    private static boolean isPanelUrl(String url) {
        if (url == null) return false;
        Uri u = Uri.parse(url);
        String path = u.getPath() == null ? "" : u.getPath();
        return isOurs(u) && (path.contains("/dashboard") || path.equals("/admin") || path.startsWith("/admin/"));
    }

    /** MenuPlus pages stay in the app; phone, WhatsApp, maps etc. open outside. */
    private boolean openOutside(Uri uri) {
        String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase();
        if (path.endsWith(".apk")) {
            openInBrowser(uri);
            return true;
        }
        if (isOurs(uri)) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Throwable ignored) {
        }
        return true;
    }

    private void openInBrowser(Uri uri) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else moveTaskToBack(true);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        inFront = true;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.cancel(2);
            nm.cancel(3);
        }
    }

    /** The WebView is NOT paused here: orders keep arriving and printing in the background. */
    @Override
    protected void onPause() {
        super.onPause();
        inFront = false;
        CookieManager.getInstance().flush();
    }

    /** Ask once to be left out of battery saving so Android doesn't stop the app. */
    private void askNoBatteryLimit() {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                i.setData(Uri.parse("package:" + getPackageName()));
                startActivity(i);
            }
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onDestroy() {
        KeepAliveService.pageAlive = false;
        printer.unbind(this);
        web.destroy();
        super.onDestroy();
    }

    /** Exposed to the web page as window.MenuPlusPOS */
    final class Bridge {
        @JavascriptInterface
        public boolean printImage(String base64Png) {
            return printer.printPng(base64Png);
        }

        @JavascriptInterface
        public String getPrinterStatus() {
            return printer.status();
        }

        @JavascriptInterface
        public String getAppVersion() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Throwable t) {
                return "";
            }
        }

        @JavascriptInterface
        public void notifyOrder(String title, String body) {
            if (inFront) return;
            try {
                Context c = MainActivity.this;
                Notification.Builder b = Build.VERSION.SDK_INT >= 26
                        ? new Notification.Builder(c, KeepAliveService.CH_ORDERS)
                        : new Notification.Builder(c).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL);
                b.setContentTitle(title).setContentText(body).setSmallIcon(R.mipmap.ic_launcher)
                        .setAutoCancel(true).setContentIntent(KeepAliveService.openApp(c));
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(2, b.build());
            } catch (Throwable ignored) {
            }
        }

        /** Only the permissions this app needs, true = granted. */
        @JavascriptInterface
        public String getPermissions() {
            try {
                org.json.JSONObject o = new org.json.JSONObject();
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                o.put("notifications", nm == null || Build.VERSION.SDK_INT < 24 || nm.areNotificationsEnabled());
                if (Build.VERSION.SDK_INT >= 23) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    o.put("battery", pm != null && pm.isIgnoringBatteryOptimizations(getPackageName()));
                    o.put("overlay", Settings.canDrawOverlays(MainActivity.this));
                }
                if (Build.VERSION.SDK_INT >= 34 && nm != null) o.put("fullscreen", nm.canUseFullScreenIntent());
                return o.toString();
            } catch (Throwable t) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void openPermission(String key) {
            runOnUiThread(() -> {
                try {
                    Intent i;
                    String pkg = "package:" + getPackageName();
                    if ("battery".equals(key)) {
                        i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse(pkg));
                    } else if ("overlay".equals(key)) {
                        i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse(pkg));
                    } else if ("fullscreen".equals(key) && Build.VERSION.SDK_INT >= 34) {
                        i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse(pkg));
                    } else if ("notifications".equals(key) && Build.VERSION.SDK_INT >= 26) {
                        i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    } else {
                        i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse(pkg));
                    }
                    startActivity(i);
                } catch (Throwable t) {
                    try {
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                    } catch (Throwable ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public void setWatch(String origin, String rid) {
            KeepAliveService.saveWatch(MainActivity.this, origin, rid);
        }

        @JavascriptInterface
        public void setMenuUrl(String url) {
            // v1 tab bar is gone; kept so older dashboard code can still call it.
        }
    }
}
