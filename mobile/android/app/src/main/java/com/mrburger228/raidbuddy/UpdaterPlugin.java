package com.mrburger228.raidbuddy;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Обновление приложения: скачивает APK из релиза на GitHub и открывает установку Android, её подтверждает человек.
 * Страница передаёт только номер версии, адрес собирается здесь: поставить что-то постороннее через неё нельзя.
 * Подпись проверяет сам Android: APK с чужим ключом поверх этого приложения не встанет.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private static final String RELEASES = "https://github.com/MrBurger228/raid-buddy/releases/download/";
    private final ExecutorService queue = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        // после обновления скачанный файл больше не нужен
        queue.execute(() -> {
            if (newerVersion(apk()) == null) apk().delete();
        });
    }

    @Override
    protected void handleOnDestroy() {
        queue.shutdown();
    }

    @PluginMethod
    public void install(PluginCall call) {
        String version = call.getString("version", "");
        if (!version.matches("\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}")) {
            call.reject("Неверный номер версии", "install");
            return;
        }
        queue.execute(() -> {
            try {
                if (!version.equals(newerVersion(apk()))) download(version);
            } catch (IOException e) {
                call.reject(String.valueOf(e.getMessage()), "net");
                return;
            }
            if (!version.equals(newerVersion(apk()))) {
                call.reject("Скачанный файл не подходит", "install");
                return;
            }
            getActivity().runOnUiThread(() -> open(call));
        });
    }

    private File apk() {
        return new File(getContext().getCacheDir(), "update/RaidBuddy.apk");
    }

    /** Номер версии в файле, если это целый APK этого же приложения и он новее установленного. */
    private String newerVersion(File file) {
        try {
            var pm = getContext().getPackageManager();
            PackageInfo own = pm.getPackageInfo(getContext().getPackageName(), 0);
            PackageInfo next = file.exists() ? pm.getPackageArchiveInfo(file.getPath(), 0) : null;
            if (next == null || !own.packageName.equals(next.packageName)) return null;
            return PackageInfoCompat.getLongVersionCode(next) > PackageInfoCompat.getLongVersionCode(own) ? next.versionName : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void download(String version) throws IOException {
        File file = apk(), part = new File(file.getPath() + ".part");
        file.getParentFile().mkdirs();
        HttpURLConnection http = (HttpURLConnection) new URL(RELEASES + "v" + version + "/RaidBuddy-Android-" + version + ".apk").openConnection();
        http.setConnectTimeout(15000);
        http.setReadTimeout(20000);
        try {
            if (http.getResponseCode() != 200) throw new IOException("GitHub ответил " + http.getResponseCode());
            long total = http.getContentLengthLong(), done = 0;
            int shown = -1;
            try (InputStream in = http.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0; ) {
                    out.write(buf, 0, n);
                    done += n;
                    int percent = total > 0 ? (int) (done * 100 / total) : 0;
                    if (percent != shown) notifyListeners("progress", new JSObject().put("percent", shown = percent));
                }
            }
            if (total > 0 && done != total) throw new IOException("Файл скачан не полностью");
            file.delete();
            if (!part.renameTo(file)) throw new IOException("Не удалось сохранить файл");
        } finally {
            http.disconnect();
            part.delete();
        }
    }

    // Нет разрешения ставить приложения — Android сам предложит его включить и после этого продолжит установку.
    private void open(PluginCall call) {
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk());
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject(String.valueOf(e.getMessage()), "install");
        }
    }
}
