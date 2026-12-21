package io.menuplus.pos;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** After a restart (or an app update) start watching for orders again without opening the app. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        KeepAliveService.start(c);
    }
}
