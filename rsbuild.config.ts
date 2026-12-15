import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginSass } from '@rsbuild/plugin-sass';
import { pluginBasicSsl } from './scripts/rsbuild-plugin-basic-ssl';

const path = require('path');

export default defineConfig({
    plugins: [
        pluginSass({
            sassLoaderOptions: {
                sourceMap: true,
                sassOptions: {
                    // includePaths: [path.resolve(__dirname, 'src')],
                },
                additionalData: (content, loaderContext) => {
                    if (!loaderContext.resourcePath.includes('/src/external/deriv-dtrader-v1/')) return content;
                    const base = path.resolve(__dirname, 'src/external/deriv-dtrader-v1/packages/shared/src/styles');
                    return ['constants/layout.scss', 'mixins.scss', 'fonts.scss', 'inline-icons.scss', 'devices.scss']
                        .map(file => `@import "${path.join(base, file)}";`).join('\n') + '\n' + content;
                },
            },
            exclude: /node_modules/,
        }),
        pluginReact(),
        pluginBasicSsl(),
    ],
    source: {
        entry: {
            index: './src/main.tsx',
        },
        define: {
            'process.env': {
                APP_ENV: JSON.stringify(process.env.APP_ENV),
                CLIENT_ID: JSON.stringify(process.env.CLIENT_ID),
                APP_ID: JSON.stringify(process.env.APP_ID),
                GD_CLIENT_ID: JSON.stringify(process.env.GD_CLIENT_ID),
                GD_APP_ID: JSON.stringify(process.env.GD_APP_ID),
                GD_API_KEY: JSON.stringify(process.env.GD_API_KEY),
            },
        },
        alias: {
            react: path.resolve('./node_modules/react'),
            'react-dom': path.resolve('./node_modules/react-dom'),
            '@/external': path.resolve(__dirname, './src/external'),
            '@/components': path.resolve(__dirname, './src/components'),
            '@/hooks': path.resolve(__dirname, './src/hooks'),
            '@/utils': path.resolve(__dirname, './src/utils'),
            '@/constants': path.resolve(__dirname, './src/constants'),
            '@/stores': path.resolve(__dirname, './src/stores'),
            'react-router-dom-v5': path.resolve(__dirname, './node_modules/react-router-dom-v5'),
            '@deriv/core-v1/src': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src'),
            '@deriv/trader-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/index.tsx'),
            '@deriv/trader-v1/src/Stores': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Stores'),
            '@deriv/stores-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/stores/src'),
            '@deriv/stores-v1/types': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/stores/types.ts'),
            '@deriv/shared-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/shared/src'),
            '@deriv/components-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/components/src'),
            '@deriv/api-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/api/src'),
            '@deriv/api-v2-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/api-v2/src'),
            '@deriv/reports-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src'),
            '@deriv/reports-v1/src/Stores': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/Stores'),
            '@deriv/utils-v1': path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/utils/src'),
            CoreApp: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/App'),
            CoreServices: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Services'),
            CoreStores: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Stores'),
            CoreCommon: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/_common'),
            CoreUtils: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Utils'),
            CoreAssets: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Assets'),
            CoreModules: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Modules'),
            CoreConstants: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Constants'),
            CoreSass: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/sass'),
            Stores: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/core/src/Stores'),
            TraderApp: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/App'),
            TraderAppV2: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/AppV2'),
            TraderServices: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Services'),
            TraderStores: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Stores'),
            TraderCommon: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/_common'),
            TraderUtils: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Utils'),
            TraderAssets: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Assets'),
            TraderModules: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Modules'),
            TraderSass: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/sass'),
            TraderConstants: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Constants'),
            TraderTypes: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Types'),
            TraderImages: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/public/images'),
            TraderFonts: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/public/fonts'),
            TraderDocuments: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/trader/src/Documents'),
            Containers: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/Containers'),
            ReportsSass: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/sass'),
            ReportsConstants: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/Constants'),
            ReportsModules: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/Modules'),
            ReportsCommon: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/_common'),
            ReportsStores: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/Stores'),
            Components: path.resolve(__dirname, './src/external/deriv-dtrader-v1/packages/reports/src/Components'),
        },
    },
    output: {
        copy: [
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist/*',
                to: 'js/smartcharts/[name][ext]',
                globOptions: {
                    ignore: ['**/*.LICENSE.txt'],
                },
            },
            { from: 'node_modules/@deriv-com/smartcharts-champion/dist/assets/*', to: 'assets/[name][ext]' },
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist/assets/fonts/*',
                to: 'assets/fonts/[name][ext]',
            },
            {
                from: 'node_modules/@deriv-com/smartcharts-champion/dist/assets/shaders/*',
                to: 'assets/shaders/[name][ext]',
            },
            { from: path.join(__dirname, 'public') },
        ],
    },
    html: {
        template: './index.html',
    },
    server: {
        port: 8443,
        compress: true,
    },
    dev: {
        hmr: true,
    },
    performance: {
        // Configure Rsbuild's native bundle analyzer
        bundleAnalyze:
            process.env.BUNDLE_ANALYZE === 'true'
                ? {
                      analyzerMode: 'server',
                      analyzerHost: 'localhost',
                      analyzerPort: 8888,
                      openAnalyzer: true,
                      generateStatsFile: true,
                      statsFilename: 'stats.json',
                  }
                : undefined,
    },
    tools: {
        rspack: {
            plugins: [],
            resolve: {},
            module: {
                rules: [
                    {
                        test: /\.xml$/,
                        exclude: /node_modules/,
                        use: 'raw-loader',
                    },
                ],
            },
        },
    },
});
