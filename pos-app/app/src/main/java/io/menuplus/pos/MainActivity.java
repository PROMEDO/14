package io.menuplus.pos;

import android.annotation.SuppressLint;
import android.app.Activity;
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
        if (isOurs(uri)) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Throwable ignored) {
        }
        return true;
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
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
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
        public void setMenuUrl(String url) {
            // v1 tab bar is gone; kept so older dashboard code can still call it.
        }
    }
}
