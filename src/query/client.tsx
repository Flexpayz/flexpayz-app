import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {createContext, ReactNode, useContext, useEffect, useState} from 'react';

const DeviceUserContext = createContext('');
export const useDeviceUserId = () => useContext(DeviceUserContext);

export function createDeviceQueryClient() {
    return new QueryClient({defaultOptions: {
        queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            refetchOnWindowFocus: true,
            // Preserve explicit Retry UX; never retry authorization failures or writes.
            retry: false,
        },
        mutations: {retry: false},
    }});
}

// The auth guard keys this boundary by UID. No cache is persisted to disk or
// shared with public pages, another account, or a later login session.
export function DeviceQueryProvider({children, userId}: {children: ReactNode; userId: string}) {
    const [client] = useState(createDeviceQueryClient);
    useEffect(() => () => client.clear(), [client]);
    return <DeviceUserContext.Provider value={userId}><QueryClientProvider client={client}>{children}</QueryClientProvider></DeviceUserContext.Provider>;
}
