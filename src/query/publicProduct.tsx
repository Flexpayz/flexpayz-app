import {QueryClient, QueryClientProvider, queryOptions} from '@tanstack/react-query';
import {ReactNode, useEffect, useState} from 'react';
import {getDownloadURL, ref} from 'firebase/storage';
import {storage} from '../firebase';
import {getProduct} from '../firestore/repositories/products';

export const publicProductOptions = (id: string) => queryOptions({
    queryKey: ['public-product', id],
    queryFn: () => getProduct(id),
    enabled: Boolean(id),
});
export const publicAssetOptions = (id: string, asset: 'profile' | 'logo' | 'CV' | 'vCard') => queryOptions({
    queryKey: ['public-asset', id, asset],
    queryFn: async () => {
        const path = asset === 'profile' ? `images/${id}` : asset === 'logo' ? `images/logo-${id}` : `documents/${id}/${asset}`;
        try {return await getDownloadURL(ref(storage, path));}
        catch (error) {
            if ((error as {code?: string}).code === 'storage/object-not-found') return '';
            throw error;
        }
    },
});

// A product-scoped public boundary never consumes an authenticated editor cache.
export function PublicProductQueryProvider({children}: {children: ReactNode}) {
    const [client] = useState(() => new QueryClient({defaultOptions: {
        queries: {staleTime: 30_000, gcTime: 5 * 60_000, refetchOnWindowFocus: true, retry: false},
        mutations: {retry: false},
    }}));
    useEffect(() => () => client.clear(), [client]);
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
