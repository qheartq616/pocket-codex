package org.pocketcodex.mobile;

import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.*;
import javax.net.ssl.HttpsURLConnection;

/** Only the native layer owns the pairing key. The relay never receives it in plaintext. */
public final class PocketClient {
    public static final String URL_STRING=Relay.ORIGIN+"/pocket-codex/v1";
    private static final SecureRandom RNG=new SecureRandom();
    private static final Base64.Encoder B64=Base64.getUrlEncoder().withoutPadding();
    private final Set<HttpsURLConnection> connections=java.util.concurrent.ConcurrentHashMap.newKeySet();
    private volatile boolean cancelled;
    public void cancel(){
        cancelled=true;
        for(HttpsURLConnection connection:connections)connection.disconnect();
    }
    public void check()throws IOException{if(cancelled||Thread.currentThread().isInterrupted())throw new IOException("传输已取消");}
    private volatile byte[] key;
    private volatile String epoch;
    public PocketClient(byte[] key){this.key=key;}
    public boolean paired(){return key!=null;}
    public void logout(){key=null;epoch=null;}
    private static byte[] random(int n){byte[] b=new byte[n];RNG.nextBytes(b);return b;}
    private static byte[] bytes(String text){return text.getBytes(StandardCharsets.UTF_8);}
    private static String seal(byte[] k,String aad,JSONObject obj) throws Exception{
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");byte[] iv=random(12);
        c.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(k,"AES"),new GCMParameterSpec(128,iv));c.updateAAD(bytes(aad));
        byte[] out=c.doFinal(bytes(obj.toString())), packet=Arrays.copyOf(iv,out.length+12);
        System.arraycopy(out,0,packet,12,out.length);return B64.encodeToString(packet);
    }
    private static JSONObject open(byte[] k,String aad,String text)throws Exception{
        byte[] data=Base64.getUrlDecoder().decode(text);if(data.length<29)throw new IOException("电脑响应不完整");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,new SecretKeySpec(k,"AES"),new GCMParameterSpec(128,data,0,12));c.updateAAD(bytes(aad));
        return new JSONObject(new String(c.doFinal(data,12,data.length-12),StandardCharsets.UTF_8));
    }
    private JSONObject request(String mode,byte[] k,JSONObject q)throws Exception{
        String id=UUID.randomUUID().toString();q.put("id",id).put("time",System.currentTimeMillis());
        byte[] body=bytes(mode+"."+seal(k,"pocket/1/"+mode,q));
        if(body.length>196608)throw new IOException("内容过长，请分开发送");
        HttpsURLConnection http=(HttpsURLConnection)new URL(URL_STRING).openConnection(Proxy.NO_PROXY);
        http.setInstanceFollowRedirects(false);http.setUseCaches(false);http.setRequestMethod("POST");http.setDoOutput(true);
        http.setRequestProperty("Content-Type","application/octet-stream");http.setConnectTimeout(10000);http.setReadTimeout(42000);http.setFixedLengthStreamingMode(body.length);
        connections.add(http);
        try{
            check();
            try(OutputStream os=http.getOutputStream()){os.write(body);}
            int status=http.getResponseCode();
            if(status==403)throw new IOException(mode.equals("P")?"配对码已用过或过期，请在电脑按 P 回车刷新":"设备未授权或时间不准，请检查手机时间及配对");
            if(status!=200)throw new IOException("暂时连不上电脑，请确认 Pocket 窗口开着（"+status+"）");
            ByteArrayOutputStream buf=new ByteArrayOutputStream();byte[] temp=new byte[16384];
            try(InputStream in=http.getInputStream()){int n;while((n=in.read(temp))!=-1){if(buf.size()+n>16777216)throw new IOException("响应过大");buf.write(temp,0,n);}}
            return open(k,"pocket/1/reply/"+id,buf.toString("UTF-8"));
        }finally{connections.remove(http);if(cancelled)http.disconnect();}
    }
    public synchronized byte[] pair(String ticket)throws Exception{
        if(!ticket.matches("PCX1:[A-Za-z0-9_-]{43}"))throw new IOException("请扫描 Pocket 窗口中的配对码");
        byte[] next=random(32);
        JSONObject answer=request("P",Base64.getUrlDecoder().decode(ticket.substring(5)),new JSONObject().put("op","pair").put("device",B64.encodeToString(next)));
        if(!answer.optBoolean("ok"))throw new IOException("配对未完成");epoch=answer.getString("epoch");key=next;return next;
    }
    private synchronized void hello(byte[] k)throws Exception{
        if(epoch==null&&key==k)epoch=request("D",k,new JSONObject().put("op","hello")).getString("epoch");
    }
    public JSONObject call(JSONObject q)throws Exception{
        byte[] k=key;if(k==null)throw new IOException("请先与电脑配对");
        if(epoch==null)hello(k);
        if(k!=key)throw new IOException("配对已变更");
        JSONObject res=request("D",k,q.put("epoch",epoch));
        if(k!=key)throw new IOException("配对已变更");
        if(!res.optBoolean("ok")){
            if("epoch".equals(res.optString("code")))epoch=null;
            throw new IOException(res.optString("error","电脑未完成操作"));
        }
        return res.getJSONObject("data");
    }
    public void download(String thread,String file,OutputStream os)throws Exception{
        long offset=0,total=-1;
        do{
            JSONObject c=call(new JSONObject().put("op","chunk").put("file",file).put("thread",thread).put("offset",offset));
            byte[] bytes=Base64.getDecoder().decode(c.getString("bytes"));
            if(total<0)total=c.getLong("size");
            if(c.getLong("size")!=total||offset+bytes.length!=c.getLong("next")||offset+bytes.length>total||(bytes.length==0&&total>offset))throw new IOException("文件已更新，请重新下载");
            os.write(bytes);offset+=bytes.length;
        }while(offset<total);
    }
}
