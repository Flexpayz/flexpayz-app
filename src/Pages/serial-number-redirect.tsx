import {useEffect, useRef, useState} from 'react';
import {useLocation, useNavigate} from 'react-router';
import {QueryClient, QueryClientProvider, useQuery} from '@tanstack/react-query';
import {Alert} from '@mui/material';
import {AppButton, PageShell} from '../components/design-system';
import {PublicLoadingPage} from '../components/public-loading-page';
import {PublicLanguageProvider, usePublicLanguage} from '../public-i18n';
import {getSerialDestination, serialNumberOptions} from '../query/serialNumber';

export function SerialNumberRedirect() {
    const {search} = useLocation();
    const serial = new URLSearchParams(search).get('serialNumber') || '';
    // Serial lookups never reuse authenticated/admin query data.
    const [client] = useState(() => new QueryClient());
    useEffect(() => () => client.clear(), [client]);
    return <QueryClientProvider client={client}>
        <PublicLanguageProvider productId="">
            <SerialRedirectContent key={serial} serial={serial}/>
        </PublicLanguageProvider>
    </QueryClientProvider>;
}

function SerialRedirectContent({serial}: {serial: string}) {
    const navigate = useNavigate();
    const {t} = usePublicLanguage();
    const query = useQuery(serialNumberOptions(serial));
    const redirected = useRef(false);
    const [navigationFailed, setNavigationFailed] = useState(false);
    useEffect(() => {
        if (redirected.current || !query.isSuccess || !query.data) return;
        const destination = getSerialDestination(query.data.data);
        if (!destination) return;
        redirected.current = true;
        try {
            if (destination.external) window.location.replace(destination.url);
            else navigate(destination.url, {replace: true});
        } catch {setNavigationFailed(true);}
    }, [query.data, query.dataUpdatedAt, query.isSuccess, navigate]);

    const message = !serial ? t('serial.missing') : query.isError || navigationFailed ? t('serial.failed') :
        query.data === null ? t('serial.unknown') : query.data && !query.data.data.productID ? t('serial.unassigned') : null;
    if (!message) return <PublicLoadingPage/>;
    return <PageShell maxWidth="sm">
        <Alert severity="error">{message}</Alert>
        {serial && (query.isError || navigationFailed) && <AppButton variant="contained" disabled={query.isFetching} onClick={() => {
            redirected.current = false;
            setNavigationFailed(false);
            void query.refetch();
        }}>{t('public.retry')}</AppButton>}
    </PageShell>;
}
