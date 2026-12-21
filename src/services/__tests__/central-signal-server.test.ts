describe('central signal server client', () => {
    const signal = {
        signal_id: 'signal-1',
        market: '1HZ10V',
        contract_type: 'EVEN_ODD',
        prediction: 'EVEN',
        barrier: null,
        confidence: 0.84,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 10000).toISOString(),
        model_version: 'test-model',
        status: 'APPROVED',
    };

    beforeEach(() => {
        jest.resetModules();
        global.fetch = jest.fn();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('returns approved central signals and coalesces concurrent reads', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({
            ok: true,
            json: async () => ({ signals: [signal] }),
        });
        const client = await import('../central-signal-server');
        const [first, second] = await Promise.all([
            client.getLatestCentralSignals(true),
            client.getLatestCentralSignals(true),
        ]);
        expect(first).toEqual([signal]);
        expect(second).toEqual([signal]);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('/api/central-signals');
    });

    it('fails closed when the central API is unavailable', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 503 });
        const client = await import('../central-signal-server');
        await expect(client.getLatestCentralSignals(true)).resolves.toEqual([]);
    });

    it('sends execution claims and settlements through the same-origin API', async () => {
        (global.fetch as jest.Mock).mockResolvedValue({ ok: true });
        const client = await import('../central-signal-server');
        await expect(client.claimCentralSignalExecution({
            signalId: 'signal-1', contractId: 123, market: '1HZ10V',
            contractFamily: 'EVEN_ODD', contractType: 'DIGITEVEN',
            purchasedAt: new Date().toISOString(), buyPrice: 1, payout: 1.9,
        })).resolves.toBe(true);
        await expect(client.settleCentralSignalExecution({
            signalId: 'signal-1', contractId: 123, outcome: 'WIN', profit: 0.9,
        })).resolves.toBe(true);
        expect(global.fetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body).action).toBe('claim');
        expect(JSON.parse((global.fetch as jest.Mock).mock.calls[1][1].body).action).toBe('settle');
    });
});
