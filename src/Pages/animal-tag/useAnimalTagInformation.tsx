import {useQueryClient} from '@tanstack/react-query';
import {AnimalTagConfig, defaultAnimalTagConfig} from './config';
import {createContext, Dispatch, ReactNode, SetStateAction, useEffect, useRef, useState} from 'react';
import {animalTagKey, useUpdateAnimalTag, mergeAnimalTagDraft} from '../../query/animalTag';

export interface AnimalTagInformation {
    state: AnimalTagConfig;
    setState: Dispatch<SetStateAction<AnimalTagConfig>>;
    originalState: AnimalTagConfig;
    saving: boolean;
    saveError: string;
    saved: boolean;
    save: () => Promise<void>;
}
export const AnimalTagInformationContext = createContext<AnimalTagInformation>({
    state: defaultAnimalTagConfig, originalState: defaultAnimalTagConfig,
    setState: () => {}, saving: false, saveError: '', saved: false, save: async () => {},
});

export function AnimalTagInformationContextProvider({children, productId, serverTag}: {
    children: ReactNode; productId: string; serverTag: AnimalTagConfig;
}) {
    const client = useQueryClient();
    const [editor, setEditor] = useState({draft: serverTag, baseline: serverTag});
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const [saveError, setSaveError] = useState('');
    const [saved, setSaved] = useState(false);
    const {mutateAsync} = useUpdateAnimalTag();
    useEffect(() => {
        if (savingRef.current) return;
        // Query observer props can lag the synchronous cache update after saving.
        const remote = client.getQueryData<AnimalTagConfig>(animalTagKey(productId)) || serverTag;
        setEditor(previous => ({draft: mergeAnimalTagDraft(remote, previous.draft, previous.baseline), baseline: remote}));
    }, [serverTag, saving, client, productId]);
    const setState: Dispatch<SetStateAction<AnimalTagConfig>> = update => {
        setSaved(false);
        setEditor(previous => ({...previous, draft: typeof update === 'function' ? update(previous.draft) : update}));
    };
    const save = async () => {
        if (savingRef.current) return;
        savingRef.current = true; setSaving(true); setSaveError(''); setSaved(false);
        const submitted = editor.draft;
        try {
            await mutateAsync({id: productId, data: submitted});
            // Edits made during the request remain dirty against the submitted snapshot.
            setEditor(previous => ({...previous, baseline: submitted}));
            setSaved(true);
        } catch {
            setSaveError('Animal tag could not be saved. Please try again.');
        } finally {savingRef.current = false; setSaving(false);}
    };
    return <AnimalTagInformationContext.Provider value={{state: editor.draft, originalState: editor.baseline, setState, saving, saveError, saved, save}}>{children}</AnimalTagInformationContext.Provider>;
}
