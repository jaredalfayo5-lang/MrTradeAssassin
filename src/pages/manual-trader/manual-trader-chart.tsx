import { useState } from 'react';
import { observer } from 'mobx-react-lite';
import ChunkLoader from '@/components/loader/chunk-loader';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { useSmartChartAdaptor } from '@/hooks/useSmartChartAdaptor';
import { useStore } from '@/hooks/useStore';
import { ChartTitle, SmartChart, TGranularity, TStateChangeListener } from '@deriv-com/smartcharts-champion';
import { useDevice } from '@deriv-com/ui';
import ToolbarWidgets from '../chart/toolbar-widgets';
import '@deriv-com/smartcharts-champion/dist/smartcharts.css';

type TManualTraderChartProps = {
    symbol: string;
    onSymbolChange: (symbol: string) => void;
};

const ManualTraderChart = observer(({ symbol, onSymbolChange }: TManualTraderChartProps) => {
    const { common, ui } = useStore();
    const { isDesktop, isMobile } = useDevice();
    const [chartType, setChartType] = useState('line');
    const [granularity, setGranularity] = useState(0);
    const { chartData, getQuotes, subscribeQuotes, unsubscribeQuotes } = useSmartChartAdaptor();

    const getMarketsOrder = (activeSymbols: any[]) => {
        const syntheticIndex = 'synthetic_index';
        if (!Array.isArray(activeSymbols)) return [syntheticIndex];
        const hasSynthetic = activeSymbols.some(item => item.market === syntheticIndex);
        return activeSymbols.reduce((markets: string[], item: any) => {
            if (item.market && !markets.includes(item.market)) markets.push(item.market);
            return markets;
        }, hasSynthetic ? [syntheticIndex] : []);
    };

    const handleStateChange: TStateChangeListener = () => {
        // Manual Trader chart state is deliberately local to this module.
    };

    if (!symbol || chartData.activeSymbols.length === 0) {
        return <section className='ta-manual-trader__classic-chart'><ChunkLoader message='Loading independent DTrader chart…' /></section>;
    }

    return (
        <section className='ta-manual-trader__classic-chart' aria-label='Independent DTrader chart'>
            <div className='ta-manual-trader__section-heading'>
                <div><h2>Manual Trader · DTrader chart</h2><p>Independent chart · market selector · timeframes · chart types · drawing tools</p></div>
                <span className='ta-manual-trader__quote-state'>LIVE CHART</span>
            </div>
            <div className='dashboard__chart-wrapper ta-manual-trader__native-chart' dir='ltr'>
                <SmartChart
                    id={`manual-trader-${symbol}`}
                    key={`manual-trader-chart-${symbol}`}
                    barriers={[]}
                    showLastDigitStats={false}
                    chartControlsWidgets={null}
                    enabledChartFooter={false}
                    stateChangeListener={handleStateChange}
                    toolbarWidget={() => (
                        <ToolbarWidgets
                            updateChartType={setChartType}
                            updateGranularity={setGranularity}
                            position={isDesktop ? 'top' : 'bottom'}
                            isDesktop={isDesktop}
                        />
                    )}
                    chartType={chartType}
                    isMobile={isMobile}
                    enabledNavigationWidget={isDesktop}
                    granularity={granularity as TGranularity}
                    getQuotes={getQuotes}
                    subscribeQuotes={subscribeQuotes}
                    unsubscribeQuotes={unsubscribeQuotes}
                    chartData={{ activeSymbols: chartData.activeSymbols, tradingTimes: chartData.tradingTimes }}
                    settings={{
                        assetInformation: false,
                        countdown: true,
                        isHighestLowestMarkerEnabled: false,
                        language: common.current_language.toLowerCase(),
                        position: ui.is_chart_layout_default ? 'bottom' : 'left',
                        theme: ui.is_dark_mode_on ? 'dark' : 'light',
                    }}
                    symbol={symbol}
                    topWidgets={() => <ChartTitle onChange={onSymbolChange} />}
                    isConnectionOpened={!!chart_api?.api}
                    getMarketsOrder={getMarketsOrder}
                    isLive
                    leftMargin={80}
                    drawingToolFloatingMenuPosition={isMobile ? { x: 100, y: 100 } : { x: 200, y: 200 }}
                />
            </div>
        </section>
    );
});

export default ManualTraderChart;
