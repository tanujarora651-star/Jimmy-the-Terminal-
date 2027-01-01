"""
The presenter's other video (13 December 2026) tries 2,100 settings of an RSI + EMA idea on all Bybit Bitcoin history and keeps the best.
This repeats it: 5 timeframes x RSI 10 to 30 x EMA 10 to 200, then checks what the winners did in later years and on shuffled prices.
The video does not say which 5 timeframes were used, so 15m, 30m, 1h, 4h and 1d are an assumption.

    python3 best_of_2100.py <data folder>
"""
import sys
import numpy as np,numba as nb
M=np.fromfile(sys.argv[1]+'/bybit_perp_15m.f64','<f8').reshape(-1,5)
def agg(a,ms):
    k=a[:,0]//ms*ms;i=np.flatnonzero(np.r_[True,k[1:]!=k[:-1]]);j=np.r_[i[1:],len(a)]-1
    return np.column_stack([k[i],a[i,1],np.maximum.reduceat(a[:,2],i),np.minimum.reduceat(a[:,3],i),a[j,4]])
@nb.njit(cache=True)
def ind(c,n,m):
    N=len(c);r=np.full(N,50.);e=np.empty(N);e[0]=c[0];u=d=0.
    for i in range(1,N):
        x=c[i]-c[i-1];g=max(x,0.);l=max(-x,0.)
        if i<=n:
            u+=g/n;d+=l/n
        else:
            u=(u*(n-1)+g)/n;d=(d*(n-1)+l)/n
        if i>=n:r[i]=100.-100./(1+u/d) if d>0 else 100.
        e[i]=e[i-1]+(c[i]-e[i-1])*2/(m+1)
    return r,e
@nb.njit(cache=True)
def sim(t,o,c,r,e,cost,lo,hi):
    # returns log growth per trade list summary between lo and hi; fills at the next open
    pos=0;ent=0.;armL=armS=False;n=0;s=0.;ss=0.;peak=0.;dd=0.;wins=0
    for i in range(300,len(c)-1):
        if r[i]<30:armL=True
        if r[i]>70:armS=True
        x=0
        if pos==1 and c[i]<e[i]:x=1
        if pos==-1 and c[i]>e[i]:x=1
        if x:
            g=pos*(o[i+1]/ent-1)-2*cost;pos=0
            if t[i+1]<hi:
                n+=1;s+=g;ss+=g*g;wins+=g>0;peak=max(peak,s);dd=max(dd,peak-s)
        if pos==0 and lo<=t[i+1]<hi:
            if armL and r[i]>30 and c[i]>e[i]:pos=1;ent=o[i+1];armL=False
            elif armS and r[i]<70 and c[i]<e[i]:pos=-1;ent=o[i+1];armS=False
    return n,s,ss,dd,wins
TF={'15m':9e5,'30m':18e5,'1h':36e5,'4h':144e5,'1d':864e5}
ms=lambda y:np.datetime64(f'{y}-01-01','ms').astype('int64').astype(float)
def sweep(M,cost,lo,cut,hi):
    R=[]
    for tf,w in TF.items():
        B=agg(M,w) if w>9e5 else M;t,o,c=B[:,0].copy(),B[:,1].copy(),B[:,4].copy()
        for n in range(10,31):
            for m in range(10,201,10):
                r,e=ind(c,n,m);a=sim(t,o,c,r,e,cost,lo,cut);b=sim(t,o,c,r,e,cost,cut,hi);f=sim(t,o,c,r,e,cost,lo,hi);R.append((tf,n,m,a,b,f))
    return R
lo,hi=ms(2020),ms(2026)
for cost,nm in((.00055,'his fee'),(.0009,'real costs')):
    R=sweep(M,cost,lo,ms(2023),hi);print('\n',nm,len(R),'settings; profitable over all years',sum(x[5][1]>0 for x in R))
    b=max(R,key=lambda x:x[5][1]);print(' best picked on ALL years (his way):',b[:3],'sum %+.0f%% trades %d'%(b[5][1]*100,b[5][0]),'dd %.0f%%'%(b[5][3]*100))
    T=sorted([x for x in R if x[3][0]>=20],key=lambda x:-x[3][1])
    print(' best picked on 2020-22:',[(x[:3],'%+.0f%%'%(x[3][1]*100),'then 2023-25 %+.0f%%'%(x[4][1]*100),x[4][0]) for x in T[:5]]);print(' top 20 picked: average before %+.0f%%, after %+.0f%%, still profitable %d of 20'%(np.mean([x[3][1] for x in T[:20]])*100,np.mean([x[4][1] for x in T[:20]])*100,sum(x[4][1]>0 for x in T[:20])),'| all settings after %+.0f%%'%(np.mean([x[4][1] for x in T])*100))
# same sweep on shuffled prices with no pattern at all
rng=np.random.default_rng(1);best=[]
lr=np.diff(np.log(M[:,4]));L=96*5
for k in range(12):
    idx=(rng.integers(0,len(lr)-L,len(lr)//L+1)[:,None]+np.arange(L)).ravel()[:len(lr)];sg=rng.choice([-1,1],len(lr)//L+1).repeat(L)[:len(lr)]
    c=M[0,4]*np.exp(np.r_[0,np.cumsum(lr[idx]*sg)]);o=np.r_[c[0],c[:-1]];F=np.column_stack([M[:,0],o,np.maximum(o,c),np.minimum(o,c),c])
    best.append(max(x[5][1] for x in sweep(F,.00055,lo,ms(2023),hi))*100)
print('\n shuffled prices, best of 2,100 over all years:',np.round(sorted(best)),'median %.0f%%'%np.median(best))
