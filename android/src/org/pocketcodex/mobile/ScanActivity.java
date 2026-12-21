package org.pocketcodex.mobile;
import android.app.Activity;
import android.content.Intent;
import android.hardware.Camera;
import android.os.*;
import android.view.*;
import android.widget.Toast;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

@SuppressWarnings("deprecation")
public final class ScanActivity extends Activity implements SurfaceHolder.Callback {
    private Camera camera;
    private SurfaceView surface;
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final AtomicBoolean reading=new AtomicBoolean();
    private boolean resumed=false,finished=false;
    @Override public void onCreate(Bundle state){super.onCreate(state);getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);surface=new SurfaceView(this);setContentView(surface);surface.getHolder().addCallback(this);Toast.makeText(this,"对准电脑上 Pocket 的配对二维码",Toast.LENGTH_LONG).show();}
    @Override protected void onResume(){super.onResume();resumed=true;start();}
    @Override protected void onPause(){resumed=false;release();super.onPause();}
    @Override protected void onDestroy(){worker.shutdownNow();super.onDestroy();}
    @Override public void surfaceCreated(SurfaceHolder holder){start();}
    @Override public void surfaceChanged(SurfaceHolder holder,int format,int w,int h){}
    @Override public void surfaceDestroyed(SurfaceHolder holder){release();}
    private void release(){if(camera!=null){camera.setPreviewCallback(null);camera.stopPreview();camera.release();camera=null;}}
    private void start(){
        if(!resumed||!surface.getHolder().getSurface().isValid()||camera!=null)return;
        try{
            camera=Camera.open();camera.setDisplayOrientation(90);camera.setPreviewDisplay(surface.getHolder());
            Camera.Parameters p=camera.getParameters();Camera.Size best=Collections.min(p.getSupportedPreviewSizes(),Comparator.comparingInt(a->Math.abs(a.width-1280)+Math.abs(a.height-720)));
            p.setPreviewSize(best.width,best.height);p.setPreviewFormat(android.graphics.ImageFormat.NV21);
            if(p.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(p);
            camera.setPreviewCallback((frame,cam)->{
                if(frame==null||!reading.compareAndSet(false,true))return;
                byte[] y=Arrays.copyOf(frame,best.width*best.height);
                worker.execute(()->{
                    try{LuminanceSource source=new PlanarYUVLuminanceSource(y,best.width,best.height,0,0,best.width,best.height,false);
                        for(int pass=0;pass<2;pass++)try{String result=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(pass==0?source:source.invert()))).getText();
                            if(result.matches("PCX1:[A-Za-z0-9_-]{43}")){runOnUiThread(()->{if(!finished&&resumed){finished=true;setResult(RESULT_OK,new Intent().putExtra("ticket",result));finish();}});break;}
                        }catch(ReaderException ignored){}
                    }finally{reading.set(false);}
                });
            });camera.startPreview();
        }catch(Exception e){Toast.makeText(this,"无法开启相机，请使用配对文本",Toast.LENGTH_LONG).show();finish();}
    }
}
