const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const commit = '9d9231d313952ae3b98a5bd6dd26ce864d3e63d2';
const repoUrl = 'https://github.com/jaredalfayo5-lang/tradeassassindtrader.git';
const root = process.cwd();
const vendor = path.join(root, 'src/external/deriv-dtrader-v1');
const checkout = path.join(os.tmpdir(), `deriv-dtrader-v1-${commit.slice(0, 8)}`);

const applyRuntimeSafetyPatch = () => {
    const patchFile = (relativePath, replacements, label) => {
        const target = path.join(vendor, relativePath);
        if (!fs.existsSync(target)) throw new Error(`DTrader ${label} file is missing: ${relativePath}`);
        let source = fs.readFileSync(target, 'utf8');
        for (const [unsafe, safe] of replacements) {
            if (source.includes(unsafe)) source = source.replace(unsafe, safe);
            else if (!source.includes(safe)) {
                throw new Error(`DTrader ${label} patch could not find the expected source: ${unsafe}`);
            }
        }
        fs.writeFileSync(target, source);
    };

    patchFile(
        'packages/core/src/Stores/client-store.js',
        [['LocalStore.get(LANGUAGE_KEY).replace(', "(LocalStore.get(LANGUAGE_KEY) || '').replace("]],
        'language preference safety'
    );

    patchFile(
        'packages/trader/src/App/Components/Routes/route-with-sub-routes.tsx',
        [['removeBranchName(location.pathname)', 'removeBranchName(props.location.pathname)']],
        'embedded router path'
    );

    patchFile(
        'packages/trader/src/Stores/Modules/Trading/trade-store.ts',
        [[
            'await this.prepareTradeStore();\n            this.root_store.notifications.setShouldShowPopups(true);',
            'await this.prepareTradeStore();\n            this.setTradeStatus(true);\n            this.setChartStatus(false);\n            this.root_store.notifications.setShouldShowPopups(true);'
        ]],
        'trade workspace initialization'
    );

    patchFile(
        'packages/trader/src/Modules/SmartChart/Hooks/useSmartChartsAdapter.ts',
        [[
            '            const { rawData, activeSymbols, tradingTimes } = data;',
            '            const { rawData, activeSymbols: fetchedActiveSymbols, tradingTimes } = data;'
        ], [
            '            setChartData({\n                activeSymbols,\n                tradingTimes,\n            });',
            '            const storeSymbols = Array.isArray(activeSymbols) ? toJS(activeSymbols) : [];\n            const chartSymbols = Array.isArray(fetchedActiveSymbols) && fetchedActiveSymbols.length > 0\n                ? fetchedActiveSymbols\n                : storeSymbols;\n            setChartData({\n                activeSymbols: chartSymbols,\n                tradingTimes: tradingTimes || {},\n            });'
        ]],
        'chart data fallback'
    );

    patchFile(
        'packages/trader/src/index.tsx',
        [[
            'const App = ({ passthrough }: AppProps) => (\\n    <React.Suspense fallback={null}>\\n        <ClassicDTrader passthrough={passthrough} />\\n    </React.Suspense>\\n);',
            `class TraderLoadBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
    state = { error: null as Error | null };
    static getDerivedStateFromError(error: Error) { return { error }; }
    componentDidCatch(error: Error) { console.error('Original DTrader V1 failed to mount:', error); }
    render() {
        if (this.state.error) return <div role="alert" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: 24, color: 'var(--text-general)', background: 'var(--general-section-1)' }}>Original DTrader V1 could not initialize: {this.state.error.message}</div>;
        return this.props.children;
    }
}
const App = ({ passthrough }: AppProps) => (
    <TraderLoadBoundary>
        <React.Suspense fallback={<div style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', color: 'var(--text-general)' }}>Loading original DTrader V1…</div>}>
            <ClassicDTrader passthrough={passthrough} />
        </React.Suspense>
    </TraderLoadBoundary>
);`
        ]],
        'visible DTrader V1 initialization errors'
    );

};

if (fs.existsSync(path.join(vendor, 'UPSTREAM.md'))) {
    applyRuntimeSafetyPatch();
    process.exit(0);
}
fs.rmSync(checkout, { recursive: true, force: true });
fs.rmSync(vendor, { recursive: true, force: true });
execFileSync('git', ['clone', '--filter=blob:none', '--no-checkout', repoUrl, checkout], { stdio: 'inherit' });
execFileSync('git', ['-C', checkout, 'checkout', '--detach', commit], { stdio: 'inherit' });
fs.mkdirSync(path.join(vendor, 'packages'), { recursive: true });

const packages = ['core', 'trader', 'stores', 'shared', 'components', 'api', 'api-v2', 'reports', 'utils'];
for (const name of packages) {
    const source = path.join(checkout, 'packages', name);
    const target = path.join(vendor, 'packages', name);
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(path.join(source, 'src'), path.join(target, 'src'), { recursive: true });
}
fs.copyFileSync(path.join(checkout, 'packages/stores/types.ts'), path.join(vendor, 'packages/stores/types.ts'));
fs.cpSync(path.join(checkout, 'packages/components/utils'), path.join(vendor, 'packages/components/utils'), { recursive: true });
fs.cpSync(path.join(checkout, 'packages/components/@types'), path.join(vendor, 'packages/components/@types'), { recursive: true });
fs.copyFileSync(path.join(root, 'brand.config.json'), path.join(vendor, 'brand.config.json'));
const aliasSets = {
    core: { 'App/': 'CoreApp/', 'Services/': 'CoreServices/', 'Stores/': 'CoreStores/', '_common/': 'CoreCommon/', 'Utils/': 'CoreUtils/', 'Assets/': 'CoreAssets/', 'Modules/': 'CoreModules/', 'Constants/': 'CoreConstants/', 'Sass/': 'CoreSass/' },
    trader: { 'App/': 'TraderApp/', 'AppV2/': 'TraderAppV2/', 'Services/': 'TraderServices/', 'Stores/': 'TraderStores/', '_common/': 'TraderCommon/', 'Utils/': 'TraderUtils/', 'Assets/': 'TraderAssets/', 'Modules/': 'TraderModules/', 'Sass/': 'TraderSass/', 'Constants/': 'TraderConstants/', 'Types/': 'TraderTypes/', 'Images/': 'TraderImages/', 'Fonts/': 'TraderFonts/' },
    reports: { 'Constants/': 'ReportsConstants/', 'Modules/': 'ReportsModules/', '_common/': 'ReportsCommon/', 'Sass/': 'ReportsSass/', 'Stores/': 'ReportsStores/' },
};
const packageAliases = [
    ['@deriv/core/src', '@deriv/core-v1/src'], ['@deriv/trader/src/Stores', '@deriv/trader-v1/src/Stores'],
    ['@deriv/stores/types', '@deriv/stores-v1/types'], ['@deriv/stores', '@deriv/stores-v1'],
    ['@deriv/shared', '@deriv/shared-v1'], ['@deriv/components', '@deriv/components-v1'],    ['@deriv/api-v2', '@deriv/api-v2-v1'], ['@deriv/api', '@deriv/api-v1'],
    ['@deriv/reports', '@deriv/reports-v1'], ['@deriv/utils', '@deriv/utils-v1'],
    ["'@deriv/trader'", "'@deriv/trader-v1'"], ['"@deriv/trader"', '"@deriv/trader-v1"'],
];
const visit = (dir, callback) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (['__tests__', '__mocks__'].includes(entry.name)) fs.rmSync(file, { recursive: true, force: true });
            else visit(file, callback);
        } else callback(file);
    }
};
for (const name of packages) {
    const src = path.join(vendor, 'packages', name, 'src');
    visit(src, file => {
        if (!/\.(js|jsx|ts|tsx)$/.test(file)) return;
        if (/\.(spec|test)\.(ts|tsx|js|jsx)$/.test(file)) { fs.rmSync(file); return; }
        let text = fs.readFileSync(file, 'utf8');
        if (aliasSets[name]) for (const [from, to] of Object.entries(aliasSets[name])) {
            text = text.replaceAll(`'${from}`, `'${to}`).replaceAll(`"${from}`, `"${to}`);
        }
        if (name === 'core') text = text.replaceAll("from 'Services'", "from 'CoreServices'").replaceAll("from 'Sass/", "from 'CoreSass/");
        if (name === 'trader') text = text.replaceAll("from 'Types'", "from 'TraderTypes'").replaceAll('from \"Types\"', 'from \"TraderTypes\"');
        text = text.replaceAll("from 'react-router-dom'", "from 'react-router-dom-v5'")
            .replaceAll('from "react-router-dom"', 'from "react-router-dom-v5"')
            .replaceAll("from 'react-router'", "from 'react-router-dom-v5'")
            .replaceAll('from "react-router"', 'from "react-router-dom-v5"');
        for (const [from, to] of packageAliases) text = text.replaceAll(from, to);
        if (/\.(ts|tsx)$/.test(file) && !text.startsWith('// @ts-nocheck')) text = `// @ts-nocheck\n${text}`;
        fs.writeFileSync(file, text);
    });
}
fs.writeFileSync(path.join(vendor, 'UPSTREAM.md'), `Vendored source: ${repoUrl}\nBranch: feature/classic-dtrader-v1-current\nCommit: ${commit}\nReact and ReactDOM resolve to the MrTradeAssassin host runtime.\n`);
applyRuntimeSafetyPatch();
fs.rmSync(checkout, { recursive: true, force: true });
console.log(`Prepared original DTrader V1 source at ${commit} with runtime safety patches`);