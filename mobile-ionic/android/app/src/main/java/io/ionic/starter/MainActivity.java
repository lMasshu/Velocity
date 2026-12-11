package io.ionic.starter;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(StridePushPlugin.class);
        registerPlugin(StrideCredentialsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
