import numpy as np, calendar
H=3600000; T0=calendar.timegm((2026,12,13,0,0,0))*1000
def load(s): return np.fromfile(f'prime/{s}.f64').reshape(-1,7)
def bars(m,k): n=len(m)//k; x=m[:n*k].reshape(n,k,7); return np.c_[x[:,0,0],x[:,0,1],x[:,:,2].max(1),x[:,:,3].min(1),x[:,-1,4],x[:,:,5].sum(1)]
B=dict(BTC={8:(48455.1,48569.9),7:(48383.8,48477.1)},ETH={8:(1489.27,1491.29),7:(None,1489.02),6:(1485.88,1486.67),5:(1473.07,1473.83),4:(1471.3,1472.95),3:(1467.66,1469.25),2:(1464.78,1465.84),1:(1460.63,1462.62),0:(None,1459.7)})
if __name__=='__main__':
    for s in('BTC','ETH'):
        m=load(s+'_PERP'); 
        for k in (60,30,15,5):
            b=bars(m,k); q=(b[:,0]>=T0-(4 if k==60 else 1)*H)&(b[:,0]<T0+9*H)
            if k<15 : q=(b[:,0]>=T0+(5 if s=='BTC' else 4)*H)&(b[:,0]<T0+8*H+600000)
            print(s,k); 
            for r in b[q]: print('  %5.2f'%((r[0]-T0)/H),*np.round(r[1:5],2),int(r[5]))
        print(B[s])
