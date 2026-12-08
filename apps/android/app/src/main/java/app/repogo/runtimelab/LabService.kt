package app.repogo.runtimelab

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/// Holds the app in the foreground while Chrome is in front (engine `chrome`): a cached app is frozen within seconds,
/// and its loopback servers with it. It does nothing itself; the servers run in the activity's threads.
class LabService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("lab", "Runtime Lab", NotificationManager.IMPORTANCE_LOW))
        val notification = Notification.Builder(this, "lab").setContentTitle("Runtime Lab")
            .setContentText("Serving a run to Chrome").setSmallIcon(android.R.drawable.stat_notify_sync).build()
        startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        return START_NOT_STICKY
    }
}
