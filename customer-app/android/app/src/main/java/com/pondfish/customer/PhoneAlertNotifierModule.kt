package com.pondfish.customer

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class PhoneAlertNotifierModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val MODULE_NAME = "PhoneAlertNotifier"
    const val EXTRA_ALERT_DATA = "pondfish_alert_data"
    const val EVENT_OPENED = "PondFishPhoneAlertOpened"
  }

  private val activityListener = object : BaseActivityEventListener() {
    override fun onNewIntent(intent: Intent) {
      val payload = extractPayload(intent) ?: return
      emitOpened(payload)
    }
  }

  init {
    reactContext.addActivityEventListener(activityListener)
  }

  override fun getName(): String = MODULE_NAME

  override fun invalidate() {
    reactContext.removeActivityEventListener(activityListener)
    super.invalidate()
  }

  private fun extractPayload(intent: Intent?): String? {
    if (intent == null || !intent.hasExtra(EXTRA_ALERT_DATA)) return null
    val payload = intent.getStringExtra(EXTRA_ALERT_DATA)
    intent.removeExtra(EXTRA_ALERT_DATA)
    return if (payload.isNullOrBlank()) null else payload
  }

  private fun emitOpened(payloadJson: String) {
    if (!reactContext.hasActiveReactInstance()) return
    reactContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit(EVENT_OPENED, payloadJson)
  }

  private fun ensureChannel(manager: NotificationManager): String {
    val channelId = reactContext.getString(R.string.phone_alert_channel_id)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val existing = manager.getNotificationChannel(channelId)
      if (existing == null) {
        val channel = NotificationChannel(
          channelId,
          reactContext.getString(R.string.phone_alert_channel_name),
          NotificationManager.IMPORTANCE_HIGH
        ).apply {
          lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          enableVibration(true)
        }
        manager.createNotificationChannel(channel)
      }
    }
    return channelId
  }

  @ReactMethod
  fun getInitialLocalNotification(promise: Promise) {
    try {
      val intent = reactContext.currentActivity?.intent
      promise.resolve(extractPayload(intent))
    } catch (err: Exception) {
      promise.resolve(null)
    }
  }

  @ReactMethod
  fun showNotification(
    title: String?,
    body: String?,
    dataJson: String?,
    notificationKey: String?,
    promise: Promise
  ) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val granted = ActivityCompat.checkSelfPermission(
          reactContext,
          Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
          promise.resolve(false)
          return
        }
      }

      val manager = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      if (manager == null) {
        promise.resolve(false)
        return
      }

      val channelId = ensureChannel(manager)
      val safeTitle = if (title.isNullOrBlank()) "PondFish Update" else title
      val safeBody = body ?: ""
      val notifId = if (!notificationKey.isNullOrBlank()) {
        (notificationKey.hashCode() and 0x7fffffff).coerceAtLeast(1)
      } else {
        ((System.currentTimeMillis() % Int.MAX_VALUE).toInt()).coerceAtLeast(1)
      }

      val tapIntent = Intent(reactContext, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        putExtra(EXTRA_ALERT_DATA, if (dataJson.isNullOrBlank()) "{}" else dataJson)
      }

      val pendingIntent = PendingIntent.getActivity(
        reactContext,
        notifId,
        tapIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )

      val notification = NotificationCompat.Builder(reactContext, channelId)
        .setSmallIcon(R.drawable.ic_notification)
        .setContentTitle(safeTitle)
        .setContentText(safeBody)
        .setStyle(NotificationCompat.BigTextStyle().bigText(safeBody))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setDefaults(NotificationCompat.DEFAULT_ALL)
        .setAutoCancel(true)
        .setContentIntent(pendingIntent)
        .build()

      manager.notify(notifId, notification)
      promise.resolve(true)
    } catch (err: Exception) {
      promise.reject("NOTIFICATION_DISPLAY_ERROR", err.message, err)
    }
  }
}
