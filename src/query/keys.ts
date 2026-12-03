export const deviceKeys = {
    lists: ['managed-devices'] as const,
    list: (uid: string) => ['managed-devices', uid] as const,
    products: ['managed-product'] as const,
    product: (id: string) => ['managed-product', id] as const,
    permissions: (id: string) => ['managed-permissions', id] as const,
};
