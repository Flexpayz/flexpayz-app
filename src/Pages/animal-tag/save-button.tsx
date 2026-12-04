import {useContext} from 'react';
import {Alert} from '@mui/material';
import {AppButton} from '../../components/design-system';
import {AnimalTagInformationContext} from './useAnimalTagInformation';

export function SaveButton() {
    const {state, originalState, save, saving, saveError, saved} = useContext(AnimalTagInformationContext);
    const dirty = JSON.stringify(state) !== JSON.stringify(originalState);
    return <div>
        {saveError && <Alert severity="error">{saveError}</Alert>}
        <p role="status">{saving ? 'Saving animal tag…' : dirty ? 'Unsaved changes' : saved ? 'Animal tag saved' : 'No unsaved changes'}</p>
        <AppButton variant="contained" onClick={() => void save()} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save animal tag'}</AppButton>
    </div>;
}
