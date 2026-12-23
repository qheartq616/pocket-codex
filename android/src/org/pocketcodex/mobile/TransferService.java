package org.pocketcodex.mobile;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;

public final class TransferService extends Service {
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        NotificationManager manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("transfers","附件传输",NotificationManager.IMPORTANCE_LOW));
        Intent open=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        startForeground(73,new Notification.Builder(this,"transfers").setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Pocket 正在传输文件").setContentText("轻触返回查看进度或取消").setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this,73,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT)).build());
        return START_NOT_STICKY;
    }
    @Override public void onTimeout(int startId,int type){stopSelf();}
}
