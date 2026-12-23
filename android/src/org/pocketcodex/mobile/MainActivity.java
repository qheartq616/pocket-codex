package org.pocketcodex.mobile;

import android.app.*;
import android.widget.Toast;
import android.net.Uri;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.database.Cursor;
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
    private String scanner,saveId,pickId;
    private int maxPick=6;
    private static final int PICK=31, PHOTO=32, PHOTO_PERMISSION=33;
    private Uri picture;
    private volatile String target="";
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
    static byte[] getKey(SharedPreferences prefs){
        try{String raw=prefs.getString("phone",null);if(raw==null)return null;String[] fields=raw.split("\\.");
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,wrappingKey(),new GCMParameterSpec(128,Base64.getDecoder().decode(fields[0])));return c.doFinal(Base64.getDecoder().decode(fields[1]));
        }catch(Exception e){return null;}
    }
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        prefs=getSharedPreferences("pairing",MODE_PRIVATE);client=new PocketClient(getKey(prefs));
        route(getIntent());
        ensureNotificationChannel();cleanParts(false);
        if(client.paired()&&prefs.getBoolean("alerts",false)&&getSystemService(NotificationManager.class).areNotificationsEnabled())startForegroundService(new Intent(this,PocketAlerts.class));
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},NOTIFICATIONS);
        web=new WebView(this);android.widget.FrameLayout frame=new android.widget.FrameLayout(this);
        frame.addView(web,new android.widget.FrameLayout.LayoutParams(-1,-1));setContentView(frame);
        if(Build.VERSION.SDK_INT>=30){getWindow().setDecorFitsSystemWindows(false);frame.setOnApplyWindowInsetsListener((v,i)->{
            android.graphics.Insets b=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(b.left,b.top,b.right,b.bottom);return WindowInsets.CONSUMED;});}
        WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setAllowFileAccessFromFileURLs(false);s.setAllowUniversalAccessFromFileURLs(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setCacheMode(WebSettings.LOAD_NO_CACHE);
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
    private void route(Intent intent){
        if(!"org.pocketcodex.mobile.OPEN".equals(intent.getAction()))return;
        String thread=intent.getStringExtra("thread");
        if(thread!=null&&thread.matches("[a-zA-Z0-9_-]{1,100}"))target=thread;
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);route(intent);
        web.evaluateJavascript("window.pocketOpen && window.pocketOpen()",null);
    }
    private void choose(String id,String mode){
        if(pickId!=null&&!id.equals(pickId)){reply(id,"已有附件正在选择",null);return;}
        pickId=id;
        try{
            if("camera".equals(mode)){
                if(checkSelfPermission(android.Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
                    requestPermissions(new String[]{android.Manifest.permission.CAMERA},PHOTO_PERMISSION);return;
                }
                try(FileOutputStream file=new FileOutputStream(new File(getCacheDir(),"capture.jpg"))){file.flush();}
                picture=Uri.parse("content://org.pocketcodex.mobile.camera/"+UUID.randomUUID()+".jpg");
                getSharedPreferences("capture",MODE_PRIVATE).edit().putString("uri",picture.toString()).apply();
                Intent capture=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,picture);
                capture.setClipData(ClipData.newRawUri("Pocket",picture));
                capture.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(capture,PHOTO);
            }else startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true).setType("image".equals(mode)?"image/*":"*/*"),PICK);
        }catch(Exception error){pickId=null;reply(id,"无法打开相机或文件选择器",null);}
    }
    private final Map<String,FileTransfer> transfers=new ConcurrentHashMap<>();
    private FileTransfer beginTransfer(String id){
        FileTransfer job=new FileTransfer(new PocketClient(getKey(prefs)),(sent,total)->{
            String script="window.pocketProgress && window.pocketProgress('"+id+"',"+sent+","+total+")";
            runOnUiThread(()->{if(!isDestroyed()&&transfers.containsKey(id))web.evaluateJavascript(script,null);});
        });
        transfers.put(id,job);return job;
    }
    private void cleanParts(boolean force){
        File[] files=getCacheDir().listFiles();if(files==null)return;
        for(File file:files)if(file.getName().matches("pocket-[a-f0-9-]+[.]part")&&(force||System.currentTimeMillis()-file.lastModified()>86400000L))file.delete();
    }
    private void keepTransfer(){
        try{startForegroundService(new Intent(this,TransferService.class));}catch(RuntimeException error){Toast.makeText(this,"后台运行受限，请保持 Pocket 在前台",Toast.LENGTH_SHORT).show();}
    }
    private void endTransfer(String id){
        transfers.remove(id);if(transfers.isEmpty())stopService(new Intent(this,TransferService.class));
    }
    private void upload(String id,List<Uri> uris,boolean photo){
        keepTransfer();
        pool.execute(()->{
            FileTransfer job=beginTransfer(id);
            org.json.JSONArray items=new org.json.JSONArray();
            String failureMessage=null;
            try{
                for(Uri uri:uris){
                job.uploadId=null;
                String name=photo?"photo.jpg":"file";
                long total=photo?new File(getCacheDir(),"capture.jpg").length():-1;
                if(!photo)try(Cursor cursor=getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
                    if(cursor!=null&&cursor.moveToFirst()){
                        int title=cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME),size=cursor.getColumnIndex(OpenableColumns.SIZE);
                        if(title>=0&&!cursor.isNull(title))name=cursor.getString(title);
                        if(size>=0&&!cursor.isNull(size))total=cursor.getLong(size);
                    }
                }
                try(InputStream source=photo?new FileInputStream(new File(getCacheDir(),"capture.jpg")):getContentResolver().openInputStream(uri)){
                    if(source==null)throw new IOException("附件无法打开");
                    if(total>FileTransfer.LIMIT)throw new IOException("单个附件不能超过 100 MB");
                    File staged=File.createTempFile("pocket-",".part",getCacheDir());
                    try{
                        java.security.MessageDigest digest=java.security.MessageDigest.getInstance("SHA-256");
                        digest.update(name.getBytes(java.nio.charset.StandardCharsets.UTF_8));digest.update((byte)0);
                        try(OutputStream output=new FileOutputStream(staged)){
                            byte[] buffer=new byte[65536];int count,bytes=0;
                            while((count=source.read(buffer))!=-1){
                                if(job.cancelled())throw new IOException("上传已取消");
                                bytes+=count;if(bytes>FileTransfer.LIMIT)throw new IOException("单个附件不能超过 100 MB");
                                output.write(buffer,0,count);digest.update(buffer,0,count);
                            }
                            if(total>0&&total!=bytes)throw new IOException("文件长度变化，请重新选择");
                        }
                        String fingerprint=String.format(Locale.ROOT,"%064x",new java.math.BigInteger(1,digest.digest()));
                        try(InputStream local=new FileInputStream(staged)){
                            JSONObject result=job.upload(local,name,staged.length(),fingerprint);
                            if(job.cancelled())throw new IOException("上传已取消");
                            if(name.toLowerCase(Locale.ROOT).matches(".+[.](jpe?g|png|webp|gif)")){
                                android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();options.inJustDecodeBounds=true;
                                android.graphics.BitmapFactory.decodeFile(staged.getPath(),options);options.inSampleSize=1;
                                while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>220)options.inSampleSize*=2;
                                options.inJustDecodeBounds=false;android.graphics.Bitmap image=android.graphics.BitmapFactory.decodeFile(staged.getPath(),options);
                                if(image!=null){ByteArrayOutputStream thumb=new ByteArrayOutputStream();image.compress(android.graphics.Bitmap.CompressFormat.JPEG,75,thumb);image.recycle();result.put("thumb","data:image/jpeg;base64,"+Base64.getEncoder().encodeToString(thumb.toByteArray()));}
                            }
                            items.put(result);job.uploadId=null;
                        }
                    }finally{staged.delete();}
                }
                }
            }catch(Exception error){
                failureMessage=job.cancelled()?"上传已取消":error.getMessage();
                if(failureMessage==null||!failureMessage.matches("^[一-龥].*"))failureMessage="网络中断，重新选择同一文件可续传";
                if(job.cancelled()&&job.uploadId!=null)try{client.call(new JSONObject().put("op","discard").put("upload",job.uploadId));}catch(Exception ignored){}
            }finally{
                endTransfer(id);job.close();
                if(photo)new File(getCacheDir(),"capture.jpg").delete();runOnUiThread(()->pickId=null);
            }
            try{if(items.length()==0)reply(id,failureMessage,null);else reply(id,null,new JSONObject().put("items",items).put("error",failureMessage));}catch(Exception error){failure(id,error);}
        });
    }
    private void download(String id,Uri uri,JSONObject request){
        keepTransfer();
        pool.execute(()->{
            FileTransfer job=beginTransfer(id);File temp=null;
            try{
                String file=request.getString("file");if(!file.matches("[a-f0-9]{64}"))throw new IOException("文件标识无效");
                temp=new File(getCacheDir(),"pocket-"+file+".part");
                long total=request.getLong("size"),initial=temp.length();
                if(initial>total||(initial!=total&&initial%(384*1024)!=0)){temp.delete();initial=0;}
                try(OutputStream output=new FileOutputStream(temp,true)){
                    job.download(request.getString("thread"),file,output,total,initial);
                }
                if(job.cancelled())throw new IOException("下载已取消");
                try(InputStream input=new FileInputStream(temp);OutputStream output=getContentResolver().openOutputStream(uri,"wt")){
                    if(output==null)throw new IOException("无法打开目标位置");
                    byte[] buffer=new byte[65536];int count;
                    while((count=input.read(buffer))!=-1)output.write(buffer,0,count);
                }
                reply(id,null,new JSONObject());
            }catch(Exception error){if(job.cancelled())reply(id,"下载已取消",null);else{temp=null;failure(id,error);}}
            finally{endTransfer(id);job.close();if(temp!=null)temp.delete();}
        });
    }
    static boolean publicUrl(Uri uri){
        String host=uri.getHost();
        return ("http".equals(uri.getScheme())||"https".equals(uri.getScheme()))&&host!=null&&!host.isEmpty()&&uri.getUserInfo()==null
            &&!host.equalsIgnoreCase("localhost")&&!host.startsWith("127.")&&!host.contains(":")&&!host.equals("0.0.0.0");
    }
    private void browse(String id,JSONObject request){
        try{
            Intent intent=new Intent(this,BrowserActivity.class);
            if(request.has("file")){
                String name=request.getString("name");
                if(!name.toLowerCase(Locale.ROOT).matches(".+[.]html?")||request.getLong("size")>6291456)throw new IOException("仅支持 6 MiB 内的 HTML 文件");
                intent.putExtra("file",request.getString("file")).putExtra("thread",request.getString("thread")).putExtra("entry","/"+Uri.encode(name)).putExtra("legacy",request.optBoolean("legacy"));
            }else{
                Uri uri=Uri.parse(request.getString("url"));
                if(publicUrl(uri))intent=new Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE);
                else{
                    if(!"http".equals(uri.getScheme())||uri.getUserInfo()!=null||!("localhost".equals(uri.getHost())||"127.0.0.1".equals(uri.getHost()))||uri.getPort()<1)throw new IOException("请输入有效的电脑项目地址");
                    String path=uri.getEncodedPath();if(path==null||path.isEmpty())path="/";
                    if(uri.getEncodedQuery()!=null)path+="?"+uri.getEncodedQuery();
                    if(uri.getEncodedFragment()!=null)path+="#"+uri.getEncodedFragment();
                    intent.putExtra("port",uri.getPort()).putExtra("entry",path);
                }
            }
            startActivity(intent);reply(id,null,new JSONObject());
        }catch(Exception error){failure(id,error);}
    }
    public final class Native {
        @JavascriptInterface public void call(String id,String payload){
            if(id==null||!id.matches("[0-9]{1,12}")||payload==null)return;
            if(payload.length()>160000){reply(id,"请求过长",null);return;}
            final JSONObject q;
            try{q=new JSONObject(payload);}catch(Exception e){reply(id,"请求格式错误",null);return;}
            if("cancelTransfer".equals(q.optString("op"))){
                FileTransfer job=transfers.get(q.optString("transfer"));
                if(job!=null)new Thread(job::cancel,"PocketCancel").start();
                reply(id,null,new JSONObject());return;
            }
            ("watch".equals(q.optString("op"))?events:pool).execute(()->{
                try{String op=q.getString("op");
                    switch(op){
                        case "haptic":runOnUiThread(()->web.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY));reply(id,null,new JSONObject());return;
                        case "cleanCache":if(!transfers.isEmpty())throw new IOException("传输完成后再清理");cleanParts(true);reply(id,null,new JSONObject());return;
                        case "status":reply(id,null,new JSONObject().put("paired",client.paired()).put("lastPoll",prefs.getLong("lastPoll",0)).put("notifications",getSystemService(NotificationManager.class).areNotificationsEnabled()).put("alerts",prefs.getBoolean("alerts",false)));return;
                        case "browse":runOnUiThread(()->browse(id,q));return;
                        case "target":reply(id,null,new JSONObject().put("thread",target));target="";return;
                        case "copy":getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Pocket",q.getString("text")));reply(id,null,new JSONObject());return;
                        case "pick":runOnUiThread(()->{maxPick=Math.min(6,q.optInt("remaining",6));choose(id,q.optString("mode"));});return;
                        case "background":{
                            boolean enabled=q.getBoolean("enabled");Intent service=new Intent(MainActivity.this,PocketAlerts.class);
                            if(enabled){
                                if(!getSystemService(NotificationManager.class).areNotificationsEnabled())throw new IOException("请先在系统设置中允许 Pocket 通知");
                                JSONObject state=client.call(new JSONObject().put("op","alerts").put("cursor",""));
                                prefs.edit().putBoolean("alerts",true).putString("cursor",state.getString("cursor")).apply();
                                try{startForegroundService(service);}catch(Exception error){prefs.edit().putBoolean("alerts",false).apply();throw error;}
                            }else{prefs.edit().putBoolean("alerts",false).apply();stopService(service);}
                            reply(id,null,new JSONObject());return;
                        }
                        case "forget":cleanParts(true);for(FileTransfer job:transfers.values())job.cancel();stopService(new Intent(MainActivity.this,PocketAlerts.class));prefs.edit().remove("alerts").remove("cursor").apply();getSystemService(NotificationManager.class).cancelAll();client.logout();prefs.edit().remove("phone").apply();reply(id,null,new JSONObject());return;
                        case "scan":runOnUiThread(()->{if(scanner!=null){reply(id,"正在扫码",null);return;}scanner=id;scan();});return;
                        case "pair":pair(id,q.getString("ticket"));return;
                        case "save":runOnUiThread(()->{if(saving!=null){reply(id,"已有文件正在保存",null);return;}saveId=id;saving=q;
                            Intent pick=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,q.optString("name","Pocket").replaceAll("[\\\\/\\p{Cntrl}]","_"));
                            try{startActivityForResult(pick,SAVE);}catch(Exception e){saving=null;failure(id,e);}});return;
                        case "notices":try(InputStream in=getAssets().open("licenses.txt");Scanner scanner=new Scanner(in,"UTF-8")){reply(id,null,new JSONObject().put("text",scanner.useDelimiter("\\A").next()));}return;
                        case "health":case "limits":case "suggest":case "compact":case "directory":case "clearStaged":case "queue":case "editQueue":case "cancelQueue":case "discard":case "permission":case "search":case "rename":case "fork":case "retitle":
                        case "list":case "choices":case "read":case "chunk":case "watch":case "send":case "steer":case "answer":case "archive":case "stop":reply(id,null,client.call(q));return;
                        default:reply(id,"不支持的请求",null);
                    }
                }catch(Exception e){failure(id,e);}
            });
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] result){
        super.onRequestPermissionsResult(code,permissions,result);
        if(code==PHOTO_PERMISSION){if(result.length>0&&result[0]==PackageManager.PERMISSION_GRANTED)choose(pickId,"camera");else{reply(pickId,"请允许使用相机",null);pickId=null;}}
        if(code==CAMERA){if(result.length>0&&result[0]==PackageManager.PERMISSION_GRANTED)scan();else{reply(scanner,"请允许相机扫码，或使用配对文本",null);scanner=null;}}
    }
    @Override protected void onActivityResult(int code,int result,Intent intent){
        super.onActivityResult(code,result,intent);
        if(code==PHOTO||code==PICK){
            Uri uri=code==PHOTO?picture:intent==null?null:intent.getData();
            if(code==PHOTO){getSharedPreferences("capture",MODE_PRIVATE).edit().clear().apply();if(uri!=null)revokeUriPermission(uri,3);}
            List<Uri> selected=new ArrayList<>();
            if(result==RESULT_OK&&code==PICK&&intent!=null&&intent.getClipData()!=null){
                ClipData clip=intent.getClipData();for(int index=0;index<clip.getItemCount();index++)selected.add(clip.getItemAt(index).getUri());
            }else if(result==RESULT_OK&&uri!=null)selected.add(uri);
            if(selected.size()>maxPick){reply(pickId,"最多还可选择 "+maxPick+" 个附件",null);pickId=null;return;}
            if(selected.isEmpty()||pickId==null||selected.stream().anyMatch(item->item==null||!"content".equals(item.getScheme()))){reply(pickId,"已取消添加",null);pickId=null;return;}
            upload(pickId,selected,code==PHOTO);return;
        }
        if(code==SCAN){String id=scanner;scanner=null;if(result==RESULT_OK&&intent!=null)pair(id,intent.getStringExtra("ticket"));else reply(id,"扫码已取消",null);}
        if(code==SAVE){final JSONObject q=saving;final String id=saveId;saving=null;saveId=null;
            if(result!=RESULT_OK||intent==null||intent.getData()==null||q==null){reply(id,"已取消保存",null);return;}
            download(id,intent.getData(),q);
        }
    }
    @Override public void onBackPressed(){web.evaluateJavascript("window.pocketBack && window.pocketBack()",r->{if(!"true".equals(r))moveTaskToBack(true);});}
    @Override protected void onDestroy(){for(FileTransfer job:transfers.values())new Thread(job::cancel).start();pool.shutdownNow();events.shutdownNow();web.removeJavascriptInterface("PocketNative");web.destroy();super.onDestroy();}
}
