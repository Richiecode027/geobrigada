package com.geobrigada.app;

import android.os.Bundle;
import com.geobrigada.app.rastreo.RastreoPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RastreoPlugin.class);
        registerPlugin(ArchivosPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
