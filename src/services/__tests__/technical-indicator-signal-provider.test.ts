import { analyzeTechnicalIndicators } from '../technical-indicator-signal-provider';

describe('technical indicator signal provider', () => {
  it('waits for enough fresh observations', () => {
    expect(analyzeTechnicalIndicators('R_10', Array(30).fill(100))).toBeNull();
    expect(analyzeTechnicalIndicators('R_10', Array.from({length:80},(_,i)=>100+i), Date.now(), Date.now()-20000)).toBeNull();
  });
  it('does not manufacture digit-contract signals', () => {
    const result = analyzeTechnicalIndicators('R_10', Array.from({length:100},(_,i)=>100+i));
    expect(result?.contractType === 'DIGITOVER' || result?.contractType === 'DIGITEVEN').toBe(false);
  });
  it('rejects malformed and non-positive market data', () => {
    expect(analyzeTechnicalIndicators('R_10', Array(70).fill(0))).toBeNull();
    expect(analyzeTechnicalIndicators('R_10', [1,2,NaN,...Array(70).fill(3)])).toBeNull();
  });
});
