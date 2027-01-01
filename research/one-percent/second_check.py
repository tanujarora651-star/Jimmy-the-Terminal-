# Second, independent version of the published rules, written from the Pine text, used to check run.ts.
#   python3 second_check.py <data folder>
import numpy as np,sys
H=14400000
def load(n): return np.fromfile(sys.argv[1]+'/'+n+'.f64','<f8').reshape(-1,5)
def sim(name,fine,maxb,trail,mart,fee=.00055,cap=1000.,usd=1000.,lo=0,hi=9e15):
    B=load(name+'_4h');M=load(name+'_'+fine);B=B[(B[:,0]>=lo)&(B[:,0]<hi)];st=np.searchsorted(M[:,0],B[:,0]);en=np.searchsorted(M[:,0],B[:,0]+H)
    net=0.;netflat=0.;loss=0;mult=1;tmult=1;rc=False;lw=0;skip=None
    pos={} # id-> [dir,qty,entry,remaining,tp_done]
    seen2=False;pend={} ; sl=None; tp={} ; legsl=None; notional=None; out=[];cur=None;traded=False
    for i in range(len(B)):
        t,o,h,l,c=B[i]
        # --- broker: walk the minutes
        lv=[]
        need=False
        for k,(d,p,q,s,g) in pend.items(): need|= (h>=p if d>0 else l<=p)
        for k,(d,q,e,r,dn) in pos.items(): need|= (l<=sl or (not dn and h>=tp[k])) if d>0 else (h>=sl or (not dn and l<=tp[k]))
        if need:
            for m in M[st[i]:en[i]]:
                mt,mo,mh,ml,mc=m;new=set()
                for k in list(pend):
                    d,p,q,s,g=pend[k]
                    if (d>0 and mh>=p) or (d<0 and ml<=p):
                        f=max(mo,p) if d>0 else min(mo,p);pos[k]=[d,q,f,q,False];net-=q*f*fee;del pend[k];new.add(k);traded=True
                        sl=s;tp[k]=f+d*4*abs(f-s)
                        if cur is None:cur=[mt,d,f]
                for k in list(pos):
                    d,q,e,r,dn=pos[k]
                    if (d>0 and ml<=sl) or (d<0 and mh>=sl):
                        x=sl if k in new or (d>0 and mo>=sl) or (d<0 and mo<=sl) else mo
                        net+=d*(x-e)*r-r*x*fee;del pos[k]
                    elif not dn and ((d>0 and mh>=tp[k]) or (d<0 and ml<=tp[k])):
                        net+=d*(tp[k]-e)*q/2-q/2*tp[k]*fee;pos[k][3]=q/2;pos[k][4]=True
        # --- script on the confirmed bar
        if skip and ((skip[0]>0 and h>=skip[1]) or (skip[0]<0 and l<=skip[1])): rc=False
        skip=None
        if pos: rc=False
        if not pos and traded:
            p=net-netflat;out.append((cur[0],cur[1],cur[2],p));traded=False;cur=None
            if p>0: loss=0;rc=True;lw=p/notional*100
            else: loss+=1;rc=False
            netflat=net
        if not pos: mult=5 if mart and loss>=5 else 1
        body=abs(c-o)/o*100;D=next(iter(pos.values()))[0] if pos else 0
        if D>0 and c>o and body>trail: sl=max(sl,l)
        if D<0 and c<o and body>trail: sl=min(sl,h)
        pend={};q=1<body<maxb
        if not D and q:
            d=1 if c>o else -1;p,s=(h,l) if d>0 else (l,h);rp=abs(p-s)/p*100
            if rc and rp>=lw: skip=(d,p)
            else: tmult=mult;notional=usd*tmult;pend['1']=(d,p,usd/p*tmult,s,0)
        elif D and q and '2' not in pos and not seen2 and (c>o)==(D>0) and c!=o:
            p=h if D>0 else l;pend['2']=(D,p,usd/p*tmult,sl,0)
        seen2=('2' in pos) or (D!=0 and (seen2 if i else False)) if D else False
    return net,out
if __name__=='__main__':
    for n,f in(('bitstamp','1m'),('bybit_perp','15m')):
        for mb,tr in((3,1),(3.4,1.3)):
            for mart in(0,1):
                net,o=sim(n,f,mb,tr,mart);print(n,mb,tr,mart,'net%% %.2f setups %d win %.2f'%(net/10,len(o),100*np.mean([x[3]>0 for x in o])))
