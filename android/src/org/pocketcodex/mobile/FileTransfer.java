package org.pocketcodex.mobile;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.JSONObject;

final class FileTransfer implements AutoCloseable {
    interface Progress {void update(long bytes,long total);}
    private static final int UP=98304,DOWN=384*1024,LANES=4;
    static final int LIMIT=100*1024*1024;
    private final PocketClient client;
    private final Progress progress;
    private final ExecutorService workers=Executors.newFixedThreadPool(LANES);
    private volatile boolean cancelled;
    String uploadId;
    FileTransfer(PocketClient client,Progress progress){this.client=client;this.progress=progress;}
    void cancel(){cancelled=true;workers.shutdownNow();client.cancel();}
    boolean cancelled(){return cancelled;}
    @Override public void close(){workers.shutdownNow();client.cancel();}
    private JSONObject await(Future<JSONObject> task)throws Exception{
        while(true){
            client.check();
            try{return task.get(200,TimeUnit.MILLISECONDS);}
            catch(TimeoutException waiting){}
            catch(ExecutionException error){throw new IOException(error.getCause().getMessage(),error.getCause());}
        }
    }
    private JSONObject retry(JSONObject request)throws Exception{
        for(int attempt=0;;attempt++){
            client.check();
            try{return client.call(request);}
            catch(IOException error){
                String message=String.valueOf(error.getMessage());
                if(attempt>=5||message.matches(".*(失效|未授权|上限|超过|已变化|无效|不一致|不可用|已取消|重新下载).*"))throw error;
                client.check();Thread.sleep(500L<<attempt);
            }
        }
    }
    JSONObject upload(InputStream source,String name,long total)throws Exception{return upload(source,name,total,null);}
    JSONObject upload(InputStream source,String name,long total,String fingerprint)throws Exception{
        if(total>LIMIT)throw new IOException("单个附件不能超过 100 MB");
        progress.update(0,total);
        JSONObject state=client.call(new JSONObject().put("op","watch").put("version",-1));
        if(total>state.optLong("fileLimit",16*1024*1024))throw new IOException("电脑端不支持此文件大小");
        boolean parallel=state.optBoolean("parallelUpload",false);
        BufferedInputStream stream=new BufferedInputStream(source);
        ArrayDeque<Future<JSONObject>> tasks=new ArrayDeque<>();
        int offset=0;
        if(state.optBoolean("resumable",false)&&fingerprint!=null){
            JSONObject resume=retry(new JSONObject().put("op","resumeUpload").put("fingerprint",fingerprint));
            offset=resume.getInt("offset");
            if(offset<0||offset>=total||offset%UP!=0)throw new IOException("附件断点无效");
            if(offset>0){
                uploadId=resume.getString("upload");int remaining=offset;
                while(remaining>0){int skipped=(int)stream.skip(remaining);if(skipped<=0)throw new IOException("读取断点失败");remaining-=skipped;}
                progress.update(offset,total);
            }
        }
        int confirmed=offset,next=stream.read();boolean complete=false;
        if(next<0)throw new IOException("附件为空");
        while(next>=0||!tasks.isEmpty()){
            client.check();
            while(next>=0&&tasks.size()<(parallel&&uploadId!=null?LANES:1)){
                byte[] buffer=new byte[UP];buffer[0]=(byte)next;int count=1;
                while(count<UP){int read=stream.read(buffer,count,UP-count);if(read<0)break;count+=read;}
                if(offset+count>LIMIT)throw new IOException("单个附件不能超过 100 MB");
                next=stream.read();
                JSONObject request=new JSONObject().put("op","upload").put("name",name).put("upload",uploadId)
                    .put("offset",offset).put("parallel",parallel).put("fingerprint",fingerprint).put("end",next<0)
                    .put("bytes",Base64.getUrlEncoder().withoutPadding().encodeToString(count==UP?buffer:Arrays.copyOf(buffer,count)));
                tasks.add(workers.submit(()->parallel?retry(request):client.call(request)));offset+=count;
            }
            JSONObject reply=await(tasks.remove());
            if(uploadId==null)uploadId=reply.getString("upload");
            if(!uploadId.equals(reply.getString("upload")))throw new IOException("附件编号不一致");
            confirmed=Math.max(confirmed,reply.getInt("size"));complete|=reply.optBoolean("done",false);
            progress.update(confirmed,total);
            if(next<0&&tasks.isEmpty()){
                if(confirmed!=offset||(total>0&&total!=offset)||(parallel&&!complete))throw new IOException("附件传输不完整，请重试");
                client.check();return reply.put("size",confirmed).put("done",true);
            }
        }
        throw new IOException("附件未上传");
    }
    void download(String thread,String file,OutputStream output,long total)throws Exception{
        download(thread,file,output,total,0);
    }
    void download(String thread,String file,OutputStream output,long total,long initial)throws Exception{
        if(total<0||initial<0||initial>total)throw new IOException("缺少文件大小");
        progress.update(initial,total);
        if(initial==total&&total>0)return;
        ArrayDeque<Future<JSONObject>> tasks=new ArrayDeque<>();
        long scheduled=initial,written=initial;
        do{
            client.check();
            while(tasks.size()<LANES&&(scheduled<total||scheduled==0)){
                final long offset=scheduled;
                tasks.add(workers.submit(()->retry(new JSONObject().put("op","chunk").put("download",true).put("file",file).put("thread",thread).put("offset",offset))));
                scheduled+=DOWN;
            }
            JSONObject reply=await(tasks.remove());
            byte[] data=Base64.getDecoder().decode(reply.getString("bytes"));
            if(reply.getLong("size")!=total||reply.getLong("next")!=written+data.length||data.length!=Math.min(DOWN,total-written))throw new IOException("文件已更新，请重新下载");
            client.check();output.write(data);written+=data.length;progress.update(written,total);
        }while(written<total);
    }
}
