package io.menuplus.pos;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * MenuPlus POS: two tabs (orders dashboard + public menu) and a JavaScript bridge
 * `window.MenuPlusPOS` so the dashboard prints new orders on the built-in printer.
 */
public class MainActivity extends Activity {
    private static final String HOME = "https://menuplus.io";
    private static final String ORDERS_URL = HOME + "/dashboard/orders";
    private static final int GREEN = Color.parseColor("#15803D");

    private final SunmiPrinter printer = new SunmiPrinter();
    private WebView ordersView;
    private WebView menuView;
    private TextView ordersTab;
    private TextView menuTab;
    private SharedPreferences prefs;
    private boolean menuLoaded;
    private boolean showingMenu;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("pos", MODE_PRIVATE);
        printer.bind(this);

        CookieManager.getInstance().setAcceptCookie(true);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        FrameLayout pages = new FrameLayout(this);
        ordersView = makeWebView();
        menuView = makeWebView();
        menuView.setVisibility(View.INVISIBLE);
        pages.addView(menuView, new FrameLayout.LayoutParams(-1, -1));
        pages.addView(ordersView, new FrameLayout.LayoutParams(-1, -1));
        root.addView(pages, new LinearLayout.LayoutParams(-1, 0, 1f));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setBackgroundColor(Color.WHITE);
        bar.setElevation(8f);
        ordersTab = makeTab("الطلبات");
        menuTab = makeTab("المنيو");
        // RTL order: orders on the right
        bar.addView(menuTab, new LinearLayout.LayoutParams(0, dp(52), 1f));
        bar.addView(ordersTab, new LinearLayout.LayoutParams(0, dp(52), 1f));
        root.addView(bar, new LinearLayout.LayoutParams(-1, ViewGroup.LayoutParams.WRAP_CONTENT));

        ordersTab.setOnClickListener(v -> show(false));
        menuTab.setOnClickListener(v -> show(true));
        ordersTab.setOnLongClickListener(v -> { ordersView.reload(); return true; });
        menuTab.setOnLongClickListener(v -> { menuView.reload(); return true; });

        setContentView(root);
        show(false);

        if (savedInstanceState != null) {
            ordersView.restoreState(savedInstanceState);
        } else {
            ordersView.loadUrl(ORDERS_URL);
        }
    }

    private TextView makeTab(String label) {
        TextView t = new TextView(this);
        t.setText(label);
        t.setGravity(Gravity.CENTER);
        t.setTextSize(17);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private void show(boolean menu) {
        showingMenu = menu;
        if (menu && !menuLoaded) {
            menuLoaded = true;
            menuView.loadUrl(prefs.getString("menuUrl", HOME));
        }
        // Keep both alive (INVISIBLE, not GONE) so the orders page keeps listening and printing.
        menuView.setVisibility(menu ? View.VISIBLE : View.INVISIBLE);
        ordersView.setVisibility(menu ? View.INVISIBLE : View.VISIBLE);
        (menu ? menuView : ordersView).bringToFront();
        ordersTab.setTextColor(menu ? Color.GRAY : Color.WHITE);
        ordersTab.setBackgroundColor(menu ? Color.WHITE : GREEN);
        menuTab.setTextColor(menu ? Color.WHITE : Color.GRAY);
        menuTab.setBackgroundColor(menu ? GREEN : Color.WHITE);
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private WebView makeWebView() {
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setUserAgentString(s.getUserAgentString() + " MenuPlusPOS/1");
        if (Build.VERSION.SDK_INT >= 21) CookieManager.getInstance().setAcceptThirdPartyCookies(w, true);
        w.addJavascriptInterface(new Bridge(), "MenuPlusPOS");
        w.setWebChromeClient(new WebChromeClient());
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
        });
        return w;
    }

    /** MenuPlus pages stay in the app; phone, WhatsApp, maps etc. open outside. */
    private boolean openOutside(Uri uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost();
        boolean ours = (scheme.equals("https") || scheme.equals("http"))
                && (host.equals("menuplus.io") || host.endsWith(".menuplus.io"));
        if (ours) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Throwable ignored) {
        }
        return true;
    }

    @Override
    public void onBackPressed() {
        WebView cur = showingMenu ? menuView : ordersView;
        if (cur.canGoBack()) {
            cur.goBack();
        } else if (showingMenu) {
            show(false);
        } else {
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        ordersView.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        printer.unbind(this);
        ordersView.destroy();
        menuView.destroy();
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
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
        public void setMenuUrl(String url) {
            if (url == null) return;
            Uri u = Uri.parse(url);
            String host = u.getHost() == null ? "" : u.getHost();
            if (!"https".equals(u.getScheme()) || !(host.equals("menuplus.io") || host.endsWith(".menuplus.io"))) return;
            String old = prefs.getString("menuUrl", "");
            if (url.equals(old)) return;
            prefs.edit().putString("menuUrl", url).apply();
            if (menuLoaded) runOnUiThread(() -> menuView.loadUrl(url));
        }
    }
}
