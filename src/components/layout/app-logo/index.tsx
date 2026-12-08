import { localize } from '@deriv-com/translations';
import { BrandLogo } from './BrandLogo';
import './app-logo.scss';

export const AppLogo = () => {
    return (
        <a href='/' className='app-header__logo' aria-label={localize('Home')}>
            <BrandLogo width={120} height={32} />
        </a>
    );
};
