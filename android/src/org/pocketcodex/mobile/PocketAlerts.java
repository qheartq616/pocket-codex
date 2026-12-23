package org.pocketcodex.mobile;

import android.app.*;
import android.content.*;
import android.os.IBinder;
import org.json.*;

public class PocketAlerts extends Service {
    private volatile boolean running;
    private Thread worker;
    private SharedPreferences prefs;
    private NotificationManager manager;
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(running)return START_STICKY;
        prefs=getSharedPreferences("pairing",MODE_PRIVATE);
        manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("connection","后台连接",NotificationManager.IMPORTANCE_LOW));
        startForeground(1,new Notification.Builder(this,"connection").setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Pocket · 后台通知已开启").setContentText("轻触返回 Pocket，可在电脑页关闭").setOngoing(true)
            .setContentIntent(open("",0)).build());
        running=true;
        worker=new Thread(this::watch,"PocketAlerts");worker.start();return START_STICKY;
    }
    private PendingIntent open(String thread,int code){
        Intent target=new Intent(this,MainActivity.class).setAction("org.pocketcodex.mobile.OPEN").putExtra("thread",thread)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this,code,target,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    private void watch(){
        byte[] key=MainActivity.getKey(prefs);
        if(key==null||!prefs.getBoolean("alerts",false)){stopSelf();return;}
        PocketClient client=new PocketClient(key);
        int wait=2000;
        while(running){
            try{
                JSONObject result=client.call(new JSONObject().put("op","alerts").put("cursor",prefs.getString("cursor","")));
                if(!running)return;
                prefs.edit().putLong("lastPoll",System.currentTimeMillis()).apply();
                if(wait>=16000)manager.cancel(72);
                JSONArray events=result.getJSONArray("events");
                for(int index=0;index<events.length()&&running;index++){
                    JSONObject event=events.getJSONObject(index);
                    String title;
                    switch(event.getString("status")){
                        case "completed":title="任务已完成";break;
                        case "interrupted":title="任务已停止";break;
                        case "failed":title="任务执行失败";break;
                        case "question":title="Codex 等你回答";break;
                        case "approval":title="有新的审批请求";break;
                        default:continue;
                    }
                    int code=2+(event.getString("id").hashCode()&0x3fffffff);
                    manager.notify(code,new Notification.Builder(this,"pocket_codex").setSmallIcon(android.R.drawable.ic_dialog_info)
                        .setContentTitle(title).setContentText("轻触查看对应会话").setAutoCancel(true)
                        .setContentIntent(open(event.getString("thread"),code)).build());
                }
                if(running)prefs.edit().putString("cursor",result.getString("cursor")).apply();wait=2000;
            }catch(Exception error){
                if(!running)return;
                if(wait==16000)try{manager.notify(72,new Notification.Builder(this,"pocket_codex").setSmallIcon(android.R.drawable.ic_dialog_alert).setContentTitle("Pocket 连接中断").setContentText("正在自动重连，轻触检查连接").setContentIntent(open("",0)).setAutoCancel(true).build());}catch(SecurityException ignored){}
                try{Thread.sleep(wait);}catch(InterruptedException stopped){return;}
                wait=Math.min(wait*2,60000);
            }
        }
    }
    @Override public void onDestroy(){running=false;if(worker!=null)worker.interrupt();super.onDestroy();}
}
