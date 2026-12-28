package skin.arthub.mobile;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Capacitor 在 super.onCreate 中建立 Bridge，插件须先注册。
        registerPlugin(ArthubFolderPickerPlugin.class);
        registerPlugin(ArthubFileReaderPlugin.class);
        registerPlugin(ArthubUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        String activeWebOverride = ArthubUpdaterPlugin.getActiveOverridePath(this);
        if (activeWebOverride != null && getBridge() != null) {
            try {
                getBridge().setServerBasePath(activeWebOverride);
            } catch (Throwable ignored) {
                /* 热更新目录加载异常时自动回退内置包 */
            }
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean pending;

            @Override
            public void handleOnBackPressed() {
                if (pending) return;
                WebView view = getBridge() == null ? null : getBridge().getWebView();
                if (view == null) {
                    defaultBack();
                    return;
                }
                pending = true;
                view.evaluateJavascript(
                    "typeof window.__arthubAndroidBack === 'function' && window.__arthubAndroidBack() === true",
                    result -> {
                        pending = false;
                        if (!isFinishing() && !isDestroyed() && !"true".equals(result)) defaultBack();
                    });
            }

            private void defaultBack() {
                // Delegate at the home screen. A back gesture may background
                // the task instead of destroying it, so re-enable afterwards.
                setEnabled(false);
                try {
                    getOnBackPressedDispatcher().onBackPressed();
                } finally {
                    setEnabled(true);
                }
            }
        });

        // 手机横屏时，屏幕左侧的刘海（display cutout）默认会把窗口内容整体往右挤，
        // 被让出来的那条区域露出窗口背景色（splash 是白色 → 用户看到「白边」）。
        // 注意：横屏时刘海位于屏幕「长边」，SHORT_EDGES 只管短边（横屏的上下边），
        // 所以 API 30+ 必须用 ALWAYS 才允许窗口画进左侧刘海区域；低版本用 SHORT_EDGES 兜底，
        // 并配合深色 windowBackground，即使不能覆盖，露出的也是深色而不是白色。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            getWindow().setAttributes(attributes);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attributes);
        }

        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().setBackgroundColor(Color.parseColor("#0D0E11"));
            }
        } catch (Throwable ignored) {
            /* WebView 背景色只是防闪白，失败不影响功能 */
        }
    }
}
