import {Dispatch, SetStateAction, useCallback, useEffect, useState} from 'react';
import {BUSINESS_CARD_FIELDS, BusinessCardField, normalizeBusinessCardProduct} from '../business-card';
import type {Product} from '../firestore/schema/products';

// Server data is shared; unsaved editor fields are never stored in the query cache.
export function useBusinessCardDraft(server: Product) {
    const [state, setState] = useState(() => ({
        draft: normalizeBusinessCardProduct(server),
        dirty: new Set<BusinessCardField>(),
    }));
    useEffect(() => {
        const incoming = normalizeBusinessCardProduct(server);
        setState(({draft, dirty}) => {
            const nextDraft = {...incoming};
            const nextDirty = new Set(dirty);
            for (const field of BUSINESS_CARD_FIELDS) {
                if (dirty.has(field)) nextDraft[field] = draft[field] as never;
            }
            return {draft: nextDraft, dirty: nextDirty};
        });
    }, [server]);
    const setDraft: Dispatch<SetStateAction<Product>> = useCallback((update) => {
        setState((current) => {
            const draft = normalizeBusinessCardProduct(typeof update === 'function' ? update(current.draft) : update);
            const dirty = new Set(current.dirty);
            for (const field of BUSINESS_CARD_FIELDS) {
                // Track edits explicitly: reverting to an old value while a save
                // is in flight is still a new edit, not a clean field.
                if (draft[field] !== current.draft[field]) dirty.add(field);
            }
            return {draft, dirty};
        });
    }, []);
    const acknowledgeSaved = useCallback((saved: Partial<Product>) => {
        setState((current) => {
            const dirty = new Set(current.dirty);
            for (const field of BUSINESS_CARD_FIELDS) {
                // Only a confirmed write can acknowledge an edit. A coincidental
                // matching focus refresh cannot acknowledge a still-pending save.
                if (field in saved && current.draft[field] === saved[field]) dirty.delete(field);
            }
            return {...current, dirty};
        });
    }, []);
    return [state.draft, setDraft, acknowledgeSaved] as const;
}
