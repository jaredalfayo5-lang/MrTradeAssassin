type TBrandLogoProps = {
    width?: number;
    height?: number;
    fill?: string;
    className?: string;
};

export const BrandLogo = ({
    width = 120,
    height = 40,
    className = '',
}: TBrandLogoProps) => {
    return (
        <img
            src="/mrtradeassassin-logo.webp"
            alt="MrTradeAssassin — Analyze • Strategize • Profit"
            width={width}
            height={height}
            className={className}
            style={{ objectFit: 'contain', display: 'block' }}
        />
    );
};
