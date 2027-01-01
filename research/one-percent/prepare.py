"""
Builds clean candle files for run.ts from public GitHub copies of exchange data, and cross-checks them.

    python3 prepare.py <folder with the clones> <output data folder>

The official Binance, Bybit and Kaggle hosts were not reachable from the machine that ran this, so these copies were used:
  finom/static-klines                     Binance spot candles from the official REST API
  bluckyprime/btc-market-dashboard        Binance spot 1-minute candles from Binance Vision (unzip into <clones>/b1m)
  ff137/bitstamp-btcusd-minute-data       Bitstamp BTC/USD spot 1-minute candles
  mestoness/btc-eth-candles-history       Bybit BTCUSDT perpetual candles
  lijianwei03/btc-public-klines           Binance USDT-M perpetual candles and real funding rates
Nothing is filled in. Gaps stay gaps and are listed in manifest.json.
"""
import sys
import numpy as np,pandas as pd,json,glob,hashlib
IN,O=sys.argv[1].rstrip('/')+'/',sys.argv[2].rstrip('/')+'/'
END=1798761600000 # 2027-01-01 00:00 UTC, so every series stops at the end of 2026 at the latest
H4=14400000
ts=lambda x:pd.Timestamp(x,unit='ms').strftime('%Y-%m-%d %H:%M')
man={};checks={}
def agg(a,step):
    k=(a[:,0]//step*step);i=np.flatnonzero(np.r_[True,k[1:]!=k[:-1]]);j=np.r_[i[1:],len(a)]-1
    return np.column_stack([k[i],a[i,1],np.maximum.reduceat(a[:,2],i),np.minimum.reduceat(a[:,3],i),a[j,4]])
def save(name,a,src):
    a=a[np.argsort(a[:,0])].astype('<f8');a=a[a[:,0]<END];assert len(np.unique(a[:,0]))==len(a);assert (a[:,2]>=a[:,[1,4]].max(1)-1e-9).all() and (a[:,3]<=a[:,[1,4]].min(1)+1e-9).all() and (a[:,1:5]>0).all()
    a[:,:5].tofile(O+name+'.f64');d=np.diff(a[:,0]);st=np.median(d)
    man[name]=dict(rows=len(a),first=ts(a[0,0]),last=ts(a[-1,0]),step_min=st/60000,gaps=[(ts(a[i,0]),ts(a[i+1,0])) for i in np.flatnonzero(d!=st)][:20],n_gaps=int((d!=st).sum()),source=src,sha256=hashlib.sha256(a[:,:5].tobytes()).hexdigest());print(name,{k:v for k,v in man[name].items() if k not in('sha256','source')},flush=True)
def finom(tf):
    r={}
    for f in glob.glob(IN+f'finom/static-klines/.klines-cache/BTCUSDT/{tf}/*.json'):
        for k in json.load(open(f)): r[k[0]]=[float(z) for z in k[:5]]
    return np.array([r[k] for k in sorted(r)])
F='github.com/finom/static-klines (Binance spot REST klines)'
b4=finom('4h');b1h=finom('1h')
m=pd.read_csv(IN+'b1m/BTC_1m_2025_to_8.9.26.csv');t=pd.to_datetime(m['timestamp']).values.astype('datetime64[ms]').astype('int64')
b1=np.column_stack([t]+[m[c].values for c in('open','high','low','close')]);b1=b1[np.unique(b1[:,0],return_index=True)[1]]
save('binance_spot_1m',b1,'github.com/bluckyprime/btc-market-dashboard (Binance Vision 1m)')
g=agg(b1,H4);cnt=np.unique(b1[:,0]//H4*H4,return_counts=True)[1];full=g[cnt==240]
c=pd.DataFrame(b4).merge(pd.DataFrame(full),on=0);d=np.abs(c[['1_x','2_x','3_x','4_x']].values-c[['1_y','2_y','3_y','4_y']].values).max(1)
checks['binance spot 4h official vs rebuilt from 1m']=dict(compared=len(c),different=int((d>0.011).sum()))
new=full[full[:,0]>b4[-1,0]-1]; b4x=np.vstack([b4[b4[:,0]<new[0,0]],new]) # last cached candle may be partial, so use the rebuilt one
save('binance_spot_4h',b4x,F+' + last candles rebuilt from Binance Vision 1m')
save('binance_spot_1h',b1h,F)
h=pd.read_csv(IN+'ff137/bitstamp-btcusd-minute-data/data/historical/btcusd_bitstamp_1min_2012-2025.csv.gz');u=pd.read_csv(IN+'ff137/bitstamp-btcusd-minute-data/data/updates/btcusd_bitstamp_1min_latest.csv')
x=pd.concat([h,u]).drop_duplicates('timestamp').sort_values('timestamp');x=x[x.timestamp>=1483228800]
bs=np.column_stack([x.timestamp.values*1000.]+[x[c].values for c in('open','high','low','close')]);end=int(bs[-1,0]//H4*H4);bs=bs[bs[:,0]<end]
s='github.com/ff137/bitstamp-btcusd-minute-data (Bitstamp BTC/USD spot 1m)'
save('bitstamp_1m',bs,s);b=agg(bs,H4);save('bitstamp_4h',b,s+', 4h rebuilt from 1m')
c=pd.DataFrame(b4x).merge(pd.DataFrame(b),on=0);e=np.abs(c['4_x']/c['4_y']-1)*1e4;checks['bitstamp vs binance spot 4h close, basis points']=dict(median=e.median(),p99=e.quantile(.99),max=e.max())
M=IN+'mestoness/btc-eth-candles-history/BTCUSDT_'
s='github.com/mestoness/btc-eth-candles-history (Bybit BTCUSDT perpetual)'
for n,f in(('4h','240'),('15m','15')): save('bybit_perp_'+n,pd.read_csv(M+f+'.csv')[['timestamp','open','high','low','close']].values.astype(float),s)
L=IN+'lijianwei03/btc-public-klines/BTCUSDT-'
s='github.com/lijianwei03/btc-public-klines (Binance USDT-M perpetual /fapi/v1)'
p=pd.read_csv(L+'15m.csv.gz')[['open_time','open','high','low','close']].values.astype(float);save('binance_perp_15m',p,s);save('binance_perp_4h',agg(p,H4),s+', 4h rebuilt from 15m')
f=pd.read_csv(L+'funding.csv.gz').values.astype(float);f.astype('<f8').tofile(O+'binance_perp_funding.f64')
man['binance_perp_funding']=dict(rows=len(f),first=ts(f[0,0]),last=ts(f[-1,0]),source=s+' /fapi/v1/fundingRate',mean_rate=float(f[:,1].mean()),share_positive=float((f[:,1]>0).mean()));print(man['binance_perp_funding'])
for tf in('30m','2h'):
    save('binance_spot_'+tf,finom(tf),F)
import subprocess
for r in ('finom/static-klines','bluckyprime/btc-market-dashboard','ff137/bitstamp-btcusd-minute-data','mestoness/btc-eth-candles-history','lijianwei03/btc-public-klines'):
    man.setdefault('commits',{})[r]=subprocess.run(['git','-C',IN+r,'rev-parse','HEAD'],capture_output=True,text=True).stdout.strip()
man['cross_checks']=checks
json.dump(man,open(O+'manifest.json','w'),indent=1,default=float)
