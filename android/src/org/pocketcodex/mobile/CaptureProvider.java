package org.pocketcodex.mobile;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

public class CaptureProvider extends ContentProvider {
    @Override public boolean onCreate(){return true;}
    private File image(Uri uri){
        if(!uri.toString().equals(getContext().getSharedPreferences("capture",Context.MODE_PRIVATE).getString("uri",null)))throw new SecurityException();
        return new File(getContext().getCacheDir(),"capture.jpg");
    }
    @Override public String getType(Uri uri){return "image/jpeg";}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        return ParcelFileDescriptor.open(image(uri),ParcelFileDescriptor.parseMode(mode));
    }
    @Override public Cursor query(Uri uri,String[] columns,String selection,String[] args,String sort){
        File file=image(uri);MatrixCursor cursor=new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE});
        cursor.addRow(new Object[]{file.getName(),file.length()});return cursor;
    }
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues values,String selection,String[] args){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String selection,String[] args){throw new UnsupportedOperationException();}
}
