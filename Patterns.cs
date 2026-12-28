using System;
using System.Diagnostics;
using System.IO;
using System.Net.Sockets;
using System.Runtime.InteropServices;
internal static partial class WledAmbiPpi
{
    // Nearest 8-bit PQ codes for 25, 50, 100, 203, 400 and 1000 nits.
    private static readonly byte[] GrayLevels={64,96,128,160,200,248};

    // Separate adjacent light pools on the wall, including the strip seam.
    private static byte GrayStep(int index,int count,byte[] levels=null)
    {
        int band=index*6/count;
        int start=(band*count+5)/6, end=((band+1)*count+5)/6;
        int gap=(end-start)/6;
        if(index-start<gap/2 || end-index<=gap-gap/2)return 0;
        return (levels??GrayLevels)[band];
    }

    private static void EdgeColor(byte[] rgb,int j,StripPixel pixel,Tuning config)
    {
        // Layout already accounts for physical direction, corner and offset.
        int logical=(int)(pixel.PerimeterPosition*config.Leds);
        int side=logical<config.TopCount?0:logical<config.TopCount+config.RightCount?1:
                 logical<config.Leds-config.LeftCount?2:3;
        if(side==0 || side==3)rgb[j]=160;
        if(side==1 || side==3)rgb[j+1]=160;
        if(side==2)rgb[j+2]=160;
    }

    // Left edge RGB, right edge CMY. Moderate chroma leaves headroom for the camera.
    internal static readonly byte[,] PhotoColors = {
        {160,80,80},{80,160,80},{80,80,160},
        {80,160,160},{160,80,160},{160,160,80}
    };
    private static byte[] ReadPattern(string path,Tuning config,StripPixel[] layout)
    {
        if(!File.Exists(path))return null;
        try{
            string[] parts=File.ReadAllText(path).Split(' ');
            long until, now=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if((parts.Length!=7 && parts.Length!=9 && parts.Length!=15) || !long.TryParse(parts[0],out until) || until<=now || until>now+((parts[1]=="9"||parts[1]=="10")?60000:15000))return null;
            var v=new int[parts.Length-1];
            for(int i=0;i<v.Length;i++)if(!int.TryParse(parts[i+1],out v[i]) || v[i]<0)return null;
            if(v.Length==14){
                if(v[0]!=8 || v[6]>4096 || v[7]>4096 || v[8]>4096 || v[9]>4096 ||
                   v[10]>15 || v[11]>3 || v[12]>1 || v[13]>4095)return null;
                int total=v[6]+v[7]+v[8]+v[9];
                if(total<1 || total>4096)return null;
                // Only the temporary pattern uses this map. Capture keeps the saved layout.
                config=new Tuning {
                    Leds=total,TopCount=v[6],RightCount=v[7],BottomCount=v[8],LeftCount=v[9],
                    Top=(v[10]&1)!=0,Right=(v[10]&2)!=0,Bottom=(v[10]&4)!=0,Left=(v[10]&8)!=0,
                    StartCorner=new[]{"top-left","top-right","bottom-right","bottom-left"}[v[11]],
                    Direction=v[12]==1?"reverse":"normal",Offset=v[13],
                    Brightness=config.Brightness,Black=config.Black
                };
                layout=MapStrip(config);
            }
            else if(v[0]==7 ? (v.Length!=8 || v[6]<100 || v[6]>1000 || v[7]>2) : v.Length!=6)return null;
            int gainMax = v[0]==8 ? 150 : 225;
            if(v[0]<1 || v[0]>10 || v[1]>gainMax || v[2]>gainMax || v[3]>gainMax ||
               v[4]<50 || v[4]>250 || v[5]>200)return null;
            var test=new Tuning {Red=v[1],Green=v[2],Blue=v[3],Gamma=v[4],Saturation=v[5],
                                 Brightness=config.Brightness,Black=config.Black};
            test.BuildCurve();
            var levels=GrayLevels;
            if(v[0]==7){
                double knee=v[7]==1?.4:v[7]==2?1:.75;
                levels=Array.ConvertAll(new[]{25,50,100,203,400,1000},nits=>{
                    double light=(double)nits/v[6];
                    double x=light<=knee?light:1-(1-knee)*(1-knee)/(light+1-2*knee);
                    return (byte)Math.Round(255*(x<=.0031308?12.92*x:1.055*Math.Pow(x,1/2.4)-.055));
                });
            }
            int enabled=0,index=0;
            foreach(var pixel in layout)if(pixel.PictureSample>=0)enabled++;
            var rgb=new byte[config.Leds*3];
            for(int i=0;i<config.Leds;i++){
                if(layout[i].PictureSample<0)continue;
                int j=i*3;
                if(v[0]>=9){
                    // Three white drive levels and an ambient reference per edge, left to right or top to bottom.
                    int logical=(int)(layout[i].PerimeterPosition*config.Leds);
                    int top=config.TopCount,right=top+config.RightCount,bottom=right+config.BottomCount;
                    int len=logical<top?top:logical<right?config.RightCount:logical<bottom?config.BottomCount:config.LeftCount;
                    int local=logical<top?logical:logical<right?logical-top:logical<bottom?bottom-1-logical:config.Leds-1-logical;
                    if(v[0]==10 && (logical>=bottom || (logical>=top && logical<right))){
                        int color=local*3/len+(logical>=bottom?0:3);
                        for(int c=0;c<3;c++)rgb[j+c]=PhotoColors[color,c];
                        continue;
                    }
                    int band=local*4/len;
                    rgb[j]=rgb[j+1]=rgb[j+2]=(byte)(band==0?48:band==1?192:band==2?0:108);
                }
                else if(v[0]==8){
                    EdgeColor(rgb,j,layout[i],config);
                }
                else if(v[0]<=3)rgb[j+v[0]-1]=160;
                else if(v[0]==6){
                    rgb[j]=160;rgb[j+1]=104;rgb[j+2]=72;
                }else rgb[j]=rgb[j+1]=rgb[j+2]=(byte)(v[0]==4?160:GrayStep(index++,enabled,levels));
            }
            // Primaries and edge markers must isolate channels even at zero picture saturation.
            if(v[0]>=9){
                for(int i=0;i<rgb.Length;i++)rgb[i]=(byte)((rgb[i]*config.Brightness+50)/100);
            }
            else if(v[0]<=3 || v[0]==8)test.ApplyAudio(rgb);else test.Apply(rgb);
            return rgb;
        }catch(IOException){return null;}
        catch(UnauthorizedAccessException){return null;}
    }

    private static int udpErrors;
    private static byte sequence = 1;

    internal const int ChannelsPerPacket = 1440;
    internal static void SendDdp(UdpClient udp, System.Net.IPEndPoint endpoint, byte[] rgb, Tuning config, byte[] packet)
    {
        for (int offset = 0; offset < rgb.Length; offset += ChannelsPerPacket)
        {
            int count = Math.Min(ChannelsPerPacket, rgb.Length - offset);
            if (count <= 0) break;
            bool last = offset + count == rgb.Length;
            bool raw = config.Protocol=="dnrgb";
            int header = raw ? 4 : 10;
            if(raw) {
                packet[0]=4; packet[1]=2;
                packet[2]=(byte)((offset/3)>>8); packet[3]=(byte)(offset/3);
            } else {
            packet[0] = (byte)(last ? 0x41 : 0x40);
            packet[1] = sequence;
            sequence = (byte)(sequence % 15 + 1);
            packet[2] = 0x0B;
            packet[3] = 1;
            packet[4] = (byte)(offset >> 24);
            packet[5] = (byte)(offset >> 16);
            packet[6] = (byte)(offset >> 8);
            packet[7] = (byte)offset;
            packet[8] = (byte)(count >> 8);
            packet[9] = (byte)count;
            }
            Buffer.BlockCopy(rgb, offset, packet, header, count);
            udp.Send(packet, header + count, endpoint);

        }
    }

}
