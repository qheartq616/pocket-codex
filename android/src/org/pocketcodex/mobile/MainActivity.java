package org.pocketcodex.mobile;

import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.security.keystore.*;
import android.webkit.*;
import android.view.*;
import java.io.*;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String ORIGIN="https://appassets.androidplatform.net/";
    private static final int SCAN=21, SAVE=22, CAMERA=23, NOTIFICATIONS=24;
    private static final String NOTIFICATION_CHANNEL="pocket_codex";
    private final ExecutorService pool=Executors.newFixedThreadPool(4);
    // A previous screen's long poll must never block sending or an approval.
    private final ExecutorService events=Executors.newFixedThreadPool(2);
    private WebView web;
    private PocketClient client;
    private String scanner,saveId;
    private JSONObject saving;
    private SharedPreferences prefs;
    private static SecretKey wrappingKey()throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        String name="pocket-device-v1";
        if(store.containsAlias(name))return (SecretKey)store.getKey(name,null);
        KeyGenerator g=KeyGenerator.getInstance("AES","AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(name,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }
    private void storeKey(byte[] key)throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,wrappingKey());
        String token=Base64.getEncoder().encodeToString(c.getIV())+"."+Base64.getEncoder().encodeToString(c.doFinal(key));
        if(!prefs.edit().putString("phone",token).commit())throw new IOException("无法保存配对，请检查手机存储");
    }
    private byte[] getKey(){
        try{String raw=prefs.getString("phone",null);if(raw==null)return null;String[] fields=raw.split("\\.");
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,wrappingKey(),new GCMParameterSpec(128,Base64.getDecoder().decode(fields[0])));return c.doFinal(Base64.getDecoder().decode(fields[1]));
        }catch(Exception e){return null;}
    }
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        prefs=getSharedPreferences("pairing",MODE_PRIVATE);client=new PocketClient(getKey());
        ensureNotificationChannel();
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTIFICATIONS);
        web=new WebView(this);android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
        frame.addView(web,new android.widget.FrameLayout.LayoutParams(-1,-1));setContentView(frame);
        if(Build.VERSION.SDK_INT>=30){getWindow().setDecorFitsSystemWindows(false);frame.setOnApplyWindowInsetsListener((v,i)->{
            android.graphics.Insets b=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(b.left,b.top,b.right,b.bottom);return WindowInsets.CONSUMED;});}
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                String url=r.getUrl().toString();
                if(url.startsWith(ORIGIN)){
                    String name=url.substring(ORIGIN.length());
                    if(name.equals("index.html")||name.equals("app.js")||name.equals("app.css")){
                        try{return new WebResourceResponse(name.endsWith(".js")?"application/javascript":name.endsWith(".css")?"text/css":"text/html","UTF-8",getAssets().open(name));}catch(IOException ignored){}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Native(),"PocketNative");web.loadUrl(ORIGIN+"index.html");
    }
    private void reply(String id,String error,JSONObject data){
        if(id==null)return;
        String script="window.onPocket("+JSONObject.quote(id)+","+(error==null?"null":JSONObject.quote(error))+","+(data==null?"null":JSONObject.quote(data.toString()))+")";
        runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript(script,null);});
    }
    private void failure(String id,Exception e){
        String msg=e.getMessage();if(msg==null||!msg.matches("^[\\u4e00-\\u9fff].*"))msg="连接中断。请检查电脑端是否在线，刷新核对结果后再操作";
        reply(id,msg,null);
    }
    private void pair(String id,String ticket){pool.execute(()->{try{storeKey(client.pair(ticket.trim()));reply(id,null,new JSONObject());}catch(Exception e){failure(id,e);}});}
    private void scan(){if(checkSelfPermission(android.Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)startActivityForResult(new Intent(this,ScanActivity.class),SCAN);else requestPermissions(new String[]{android.Manifest.permission.CAMERA},CAMERA);}
    private void ensureNotificationChannel(){if(Build.VERSION.SDK_INT>=26){NotificationManager n=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);n.createNotificationChannel(new NotificationChannel(NOTIFICATION_CHANNEL,"Pocket Codex",NotificationManager.IMPORTANCE_DEFAULT));}}
    private void notifySystem(String title,String text){
        NotificationManager n=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        Intent i=new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags=PendingIntent.FLAG_UPDATE_CURRENT|(Build.VERSION.SDK_INT>=23?PendingIntent.FLAG_IMMUTABLE:0);
        PendingIntent p=PendingIntent.getActivity(this,0,i,flags);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,NOTIFICATION_CHANNEL):new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle(title).setContentText(text).setAutoCancel(true).setContentIntent(p).setWhen(System.currentTimeMillis());n.notify((int)(System.currentTimeMillis()&0x7fffffff),b.build());
    }
    public final class Native {
        @JavascriptInterface public void call(String id,String payload){
            if(id==null||!id.matches("[0-9]{1,12}")||payload==null||payload.length()>160000)return;
            final JSONObject q;
            try{q=new JSONObject(payload);}catch(Exception e){reply(id,"请求格式错误",null);return;}
            ("watch".equals(q.optString("op"))?events:pool).execute(()->{
                try{String op=q.getString("op");
                    switch(op){
                        case "status":reply(id,null,new JSONObject().put("paired",client.paired()));return;
                        case "notify":runOnUiThread(()->notifySystem(q.optString("title","Pocket"),q.optString("text","Codex 有新状态")));reply(id,null,new JSONObject());return;
                        case "forget":client.logout();prefs.edit().remove("phone").apply();reply(id,null,new JSONObject());return;
                        case "scan":runOnUiThread(()->{if(scanner!=null){reply(id,"正在扫码",null);return;}scanner=id;scan();});return;
                        case "pair":pair(id,q.getString("ticket"));return;
                        case "save":runOnUiThread(()->{if(saving!=null){reply(id,"已有文件正在保存",null);return;}saveId=id;saving=q;
                            Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,q.optString("name","Pocket").replaceAll("[\\\\/\\p{Cntrl}]","_"));
                            try{startActivityForResult(pick,SAVE);}catch(Exception e){saving=null;failure(id,e);}});return;
                        case "notices":try(InputStream in=getAssets().open("licenses.txt");Scanner scanner=new Scanner(in,"UTF-8")){reply(id,null,new JSONObject().put("text",scanner.useDelimiter("\\A").next()));}return;
                        case "list":case "choices":case "read":case "chunk":case "watch":case "send":case "steer":case "answer":case "archive":case "stop":reply(id,null,client.call(q));return;
                        default:reply(id,"不支持的请求",null);
                    }
                }catch(Exception e){failure(id,e);}
            });
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] result){
        super.onRequestPermissionsResult(code,permissions,result);
        if(code==CAMERA){if(result.length>0&&result[0]==PackageManager.PERMISSION_GRANTED)scan();else{reply(scanner,"请允许相机扫码，或使用配对文本",null);scanner=null;}}
    }
    @Override protected void onActivityResult(int code,int result,Intent intent){
        super.onActivityResult(code,result,intent);
        if(code==SCAN){String id=scanner;scanner=null;if(result==RESULT_OK&&intent!=null)pair(id,intent.getStringExtra("ticket"));else reply(id,"扫码已取消",null);}
        if(code==SAVE){final JSONObject q=saving;final String id=saveId;saving=null;saveId=null;
            if(result!=RESULT_OK||intent==null||intent.getData()==null||q==null){reply(id,"已取消保存",null);return;}
            pool.execute(()->{try{try(OutputStream os=getContentResolver().openOutputStream(intent.getData(),"w")){if(os==null)throw new IOException("无法打开目标位置");client.download(q.getString("thread"),q.getString("file"),os);}reply(id,null,new JSONObject());}catch(Exception e){reply(id,"下载未完成，请重新保存",null);}});
        }
    }
    @Override public void onBackPressed(){web.evaluateJavascript("window.pocketBack && window.pocketBack()",r->{if(!"true".equals(r))moveTaskToBack(true);});}
    @Override protected void onDestroy(){pool.shutdownNow();events.shutdownNow();web.removeJavascriptInterface("PocketNative");web.destroy();super.onDestroy();}
}
