package org.pocketcodex.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.JSONObject;

public class BrowserActivity extends Activity {
    private final String origin="https://"+UUID.randomUUID()+".invalid";
    private WebView browser;
    private PocketClient client;
    private String thread,file,entry;
    private int port;
    private boolean legacy;
    private boolean autoRefresh;
    private final Runnable refreshPage=new Runnable(){
        @Override public void run(){
            if(autoRefresh&&browser!=null&&!isFinishing()){
                if(browser.getProgress()==100)browser.reload();browser.postDelayed(this,15000);
            }
        }
    };
    private final java.util.concurrent.Semaphore slots=new java.util.concurrent.Semaphore(4);
    private Button button(String label,Runnable action){
        Button control=new Button(this, null, android.R.attr.borderlessButtonStyle);
        control.setText(label);control.setMinWidth(0);control.setMinimumWidth(0);
        control.setOnClickListener(view->action.run());return control;
    }
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        Intent intent=getIntent();
        client=new PocketClient(MainActivity.getKey(getSharedPreferences("pairing",MODE_PRIVATE)));
        thread=intent.getStringExtra("thread");file=intent.getStringExtra("file");
        port=intent.getIntExtra("port",0);legacy=intent.getBooleanExtra("legacy",false);
        entry=intent.getStringExtra("entry");
        if(!client.paired()||entry==null||!entry.startsWith("/")||entry.startsWith("//")){finish();return;}
        LinearLayout layout=new LinearLayout(this);layout.setOrientation(LinearLayout.VERTICAL);
        layout.setFitsSystemWindows(true);setContentView(layout);
        LinearLayout bar=new LinearLayout(this);bar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        layout.addView(bar,-1,-2);bar.addView(button("返回",this::onBackPressed));
        TextView title=new TextView(this);title.setSingleLine(true);title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setText(file!=null?Uri.decode(entry.substring(1)):"电脑 localhost:"+port+Uri.decode(entry));
        bar.addView(title,new LinearLayout.LayoutParams(0,-2,1));
        Button refresh=button("刷新",()->browser.reload());
        refresh.setOnLongClickListener(view->{autoRefresh=!autoRefresh;refresh.setText(autoRefresh?"15 秒":"刷新");browser.removeCallbacks(refreshPage);if(autoRefresh)browser.postDelayed(refreshPage,15000);Toast.makeText(this,autoRefresh?"每 15 秒自动刷新":"自动刷新已关闭",Toast.LENGTH_SHORT).show();return true;});
        bar.addView(refresh);bar.addView(button("关闭",this::finish));
        ProgressBar loading=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);layout.addView(loading,-1,6);
        browser=new WebView(this);layout.addView(browser,new LinearLayout.LayoutParams(-1,0,1));
        WebSettings settings=browser.getSettings();settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);settings.setBuiltInZoomControls(true);settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);settings.setLoadWithOverviewMode(true);settings.setSupportMultipleWindows(false);
        browser.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView view,int progress){loading.setProgress(progress);loading.setVisibility(progress==100?android.view.View.GONE:android.view.View.VISIBLE);}
        });
        browser.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                Uri uri=request.getUrl();if(uri.toString().startsWith(origin+"/"))return false;
                if(request.hasGesture()&&request.isForMainFrame()&&MainActivity.publicUrl(uri)){
                    new AlertDialog.Builder(BrowserActivity.this).setTitle("在手机浏览器打开？").setMessage(uri.toString())
                      .setPositiveButton("打开",(dialog,which)->{try{startActivity(new Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE));}catch(Exception ignored){}})
                      .setNegativeButton("取消",null).show();
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
                String url=request.getUrl().toString();
                if(!url.startsWith(origin+"/")||!"GET".equals(request.getMethod()))return error("仅支持当前站点的 GET 资源");
                String resource=url.substring(origin.length()).split("#",2)[0];
                slots.acquireUninterruptibly();
                try{
                    if(legacy&&file!=null){
                        if(!resource.equals(entry))return error("请更新电脑端以加载配套资源");
                        ByteArrayOutputStream buffer=new ByteArrayOutputStream();client.download(thread,file,buffer);
                        return response("text/html",buffer.toByteArray(),200);
                    }
                    JSONObject data=client.call(new JSONObject().put("op","webResource").put("navigation",true).put("thread",thread).put("file",file).put("port",port).put("resource",resource));
                    return response(data.getString("mime"),Base64.getDecoder().decode(data.getString("bytes")),200);
                }catch(Exception failure){return error(failure.getMessage());}finally{slots.release();}
            }
        });
        browser.loadUrl(origin+entry);
    }
    private WebResourceResponse error(String message){
        return response("text/plain",(message==null?"页面加载失败，请刷新":message).getBytes(StandardCharsets.UTF_8),404);
    }
    private WebResourceResponse response(String mime,byte[] bytes,int status){
        Map<String,String> headers=new HashMap<>();headers.put("Cache-Control","no-store");headers.put("Referrer-Policy","no-referrer");
        headers.put("Content-Security-Policy","default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'none'; object-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'self'");
        return new WebResourceResponse(mime,"UTF-8",status,status==200?"OK":"Unavailable",headers,new ByteArrayInputStream(bytes));
    }
    @Override protected void onPause(){if(browser!=null)browser.removeCallbacks(refreshPage);super.onPause();}
    @Override protected void onResume(){super.onResume();if(autoRefresh&&browser!=null)browser.postDelayed(refreshPage,15000);}
    @Override public void onBackPressed(){if(browser!=null&&browser.canGoBack())browser.goBack();else finish();}
    @Override protected void onDestroy(){if(browser!=null){browser.removeCallbacks(refreshPage);browser.stopLoading();((ViewGroup)browser.getParent()).removeView(browser);browser.destroy();}super.onDestroy();}
}
