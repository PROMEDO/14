package io.menuplus.pos;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.util.Base64;

import com.sunmi.peripheral.printer.InnerPrinterCallback;
import com.sunmi.peripheral.printer.InnerPrinterManager;
import com.sunmi.peripheral.printer.SunmiPrinterService;

/** Talks to the SUNMI built-in printer service (58mm, 384 dots wide). */
final class SunmiPrinter {
    private static final int MAX_WIDTH = 384;
    private volatile SunmiPrinterService service;
    private volatile boolean bound;

    void bind(Context ctx) {
        try {
            bound = InnerPrinterManager.getInstance().bindService(ctx.getApplicationContext(), new InnerPrinterCallback() {
                @Override
                protected void onConnected(SunmiPrinterService s) {
                    service = s;
                }

                @Override
                protected void onDisconnected() {
                    service = null;
                }
            });
        } catch (Throwable t) {
            bound = false;
        }
    }

    void unbind(Context ctx) {
        try {
            InnerPrinterManager.getInstance().unBindService(ctx.getApplicationContext(), new InnerPrinterCallback() {
                @Override
                protected void onConnected(SunmiPrinterService s) { }

                @Override
                protected void onDisconnected() { }
            });
        } catch (Throwable ignored) {
        }
        service = null;
    }

    /** Arabic words for the web page; "ok" when ready. */
    String status() {
        SunmiPrinterService s = service;
        if (s == null) return bound ? "جاري الاتصال" : "غير موجودة";
        try {
            int st = s.updatePrinterState();
            switch (st) {
                case 1: return "ok";
                case 2: return "جاري التشغيل";
                case 3: return "خطأ بالطابعة";
                case 4: return "الورق خلص";
                case 5: return "حارة جداً";
                case 6: return "الغطاء مفتوح";
                case 7: return "خطأ بالقص";
                case 505: return "غير موجودة";
                default: return "الحالة " + st;
            }
        } catch (Throwable t) {
            return "غير متصلة";
        }
    }

    /** Prints a base64 PNG and feeds a few lines so it can be torn off. */
    synchronized boolean printPng(String base64) {
        SunmiPrinterService s = service;
        if (s == null || base64 == null || base64.isEmpty()) return false;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            Bitmap src = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (src == null) return false;
            Bitmap bmp = flatten(src);
            s.setAlignment(1, null);
            s.printBitmap(bmp, null);
            s.lineWrap(4, null);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /** White background, at most 384px wide. */
    private static Bitmap flatten(Bitmap src) {
        Bitmap scaled = src;
        if (src.getWidth() > MAX_WIDTH) {
            int h = Math.round(src.getHeight() * (MAX_WIDTH / (float) src.getWidth()));
            scaled = Bitmap.createScaledBitmap(src, MAX_WIDTH, h, true);
        }
        Bitmap out = Bitmap.createBitmap(scaled.getWidth(), scaled.getHeight(), Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        c.drawColor(Color.WHITE);
        c.drawBitmap(scaled, 0, 0, null);
        return out;
    }
}
