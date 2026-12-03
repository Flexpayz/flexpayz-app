import {CSSProperties, FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Alert, Box, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField} from "@mui/material";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import {deleteObject, ref} from "firebase/storage";
import {useLocation, useNavigate} from "react-router";
import {storage} from "../App";
import type {Product} from "../firestore/schema/products";
import {AppButton, BackButton, FlexPayzLogo, LoadingPanel, PageShell} from "./design-system";
import {FileUploadField, UploadedFileState} from "./file-upload-field";
import {useResumableFileUpload} from "../useResumableFileUpload";
import {formatFileSize} from "../upload-files";
import {
    AUDIO_ACCEPT,
    AUDIO_MAX_SIZE_BYTES,
    UPLOAD_SONG_SLOTS,
    UploadSongFieldName,
    UploadSongMetadataState,
    UploadSongSlotDefinition,
    UploadSongSlotId,
    buildUploadSongTitleUpdate,
    getAudioTypeLabel,
    getContentTypeFromName,
    getReadyUploadSongTracks,
    getUploadSongStoragePath,
    validateAudioFile,
    validateSongTitle,
} from "../upload-songs";
import "../Pages/manager.css";
import {useQueries, useQueryClient} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {deviceKeys, useManagedProduct, useUpdateManagedProduct} from "../query/devices";
import {cacheUploadSongMetadata, uploadSongMetadataOptions} from "../query/uploadSongs";

type SaveState = "idle" | "dirty" | "saving" | "saved" | "failed";
type PageStatus = "loading" | "ready" | "not-found" | "error";
type MetadataBySlot = Record<UploadSongSlotId, UploadSongMetadataState>;
type DraftTitles = Record<UploadSongFieldName, string>;

const AUTOSAVE_DELAY = 1200;

export function UploadSongsSettingsWrapper() {
    const {search} = useLocation();
    const productId = new URLSearchParams(search).get('product_id') || '';
    const product = useManagedProduct(productId);
    const shownProduct = useRef('');
    const metadata = useQueries({queries: UPLOAD_SONG_SLOTS.map((slot) => ({
        ...uploadSongMetadataOptions(productId, slot), enabled: Boolean(product.data),
    }))});
    const retry = () => {
        void product.refetch();
        metadata.forEach((query) => {if (product.data) void query.refetch();});
    };
    if (!productId || product.data === null) return <UploadSongsEditorState state="not-found"/>;
    if (!product.data) return <UploadSongsEditorState state={product.isError ? "error" : "loading"} onRetry={retry}/>;
    if (metadata.some((query) => query.isPending) && shownProduct.current !== productId) return <UploadSongsEditorState state="loading"/>;
    shownProduct.current = productId;
    const metadataBySlot = Object.fromEntries(UPLOAD_SONG_SLOTS.map((slot, index) => [
        slot.id, metadata[index].data || {exists: false, error: "unavailable"},
    ])) as MetadataBySlot;
    return <>
        {(product.isError || metadata.some((query) => query.isError)) && <Alert severity="error">
            Some audio data could not be refreshed. Your drafts are still here.
            <AppButton onClick={retry}>Retry</AppButton>
        </Alert>}
        <UploadSongsSettings key={productId} productId={productId} productState={product.data} metadataBySlot={metadataBySlot}/>
    </>;
}

export function UploadSongsSettings({productId, productState, metadataBySlot}: {
    productId: string;
    productState: Product;
    metadataBySlot: MetadataBySlot;
}) {
    const navigate = useNavigate();
    const client = useQueryClient();
    const {mutateAsync: saveProduct} = useUpdateManagedProduct();
    const [draftTitles, setDraftTitles] = useState<DraftTitles>(() => getDraftTitles(productState));
    const [saveState, setSaveState] = useState<SaveState>("idle");
    const [saveMessage, setSaveMessage] = useState("Autosave on");
    const [removeSlot, setRemoveSlot] = useState<UploadSongSlotDefinition | null>(null);
    const [removeState, setRemoveState] = useState<"idle" | "removing" | "failed">("idle");
    const [removeError, setRemoveError] = useState("");
    const autosaveTimer = useRef<number | undefined>();

    const latestDrafts = useRef(draftTitles);
    const dirtyFields = useRef(new Set<UploadSongFieldName>());
    const revisions = useRef<Record<UploadSongFieldName, number>>({song1: 0, song2: 0, song3: 0});
    const operationTail = useRef(Promise.resolve());
    const pendingOperations = useRef(0);
    const [isWorking, setIsWorking] = useState(false);

    const runOperation = useCallback(async (operation: () => Promise<void>) => {
        pendingOperations.current += 1;
        setIsWorking(true);
        const task = operationTail.current.then(operation);
        operationTail.current = task.catch(() => undefined);
        try {await task;} finally {
            pendingOperations.current -= 1;
            setIsWorking(pendingOperations.current > 0);
        }
    }, []);

    const readyTracks = useMemo(() => getReadyUploadSongTracks(productState, productId, metadataBySlot), [metadataBySlot, productId, productState]);
    const readyCount = readyTracks.length;
    const hasInvalidReadyTitle = UPLOAD_SONG_SLOTS.some((slot) => metadataBySlot[slot.id].exists && Boolean(validateSongTitle(draftTitles[slot.field])));
    const canSave = !isWorking && !hasInvalidReadyTitle;

    const setDraftTitle = (field: UploadSongFieldName, value: string) => {
        dirtyFields.current.add(field);
        revisions.current[field] += 1;
        latestDrafts.current = {...latestDrafts.current, [field]: value};
        setDraftTitles(latestDrafts.current);
        if (!pendingOperations.current) {
            setSaveState("dirty");
            setSaveMessage("Unsaved track titles");
        }
    };

    const acknowledgeTitles = useCallback((payload: Partial<DraftTitles>, savedRevisions: Record<UploadSongFieldName, number>) => {
        const next = {...latestDrafts.current};
        for (const slot of UPLOAD_SONG_SLOTS) {
            if (slot.field in payload && revisions.current[slot.field] === savedRevisions[slot.field]) {
                dirtyFields.current.delete(slot.field);
                next[slot.field] = payload[slot.field] || "";
            }
        }
        latestDrafts.current = next;
        setDraftTitles(next);
        const hasDrafts = dirtyFields.current.size > 0;
        setSaveState(hasDrafts ? "dirty" : "saved");
        setSaveMessage(hasDrafts ? "Unsaved track titles" : "Track titles saved");
    }, []);

    const saveTitleChanges = useCallback(async (event?: FormEvent) => {
        event?.preventDefault();
        window.clearTimeout(autosaveTimer.current);
        if (pendingOperations.current) return;
        if (!canSave) {
            setSaveState("failed");
            setSaveMessage("Fix track titles before saving.");
            return;
        }
        await runOperation(async () => {
            const current = client.getQueryData<Product>(deviceKeys.product(productId)) || productState;
            const changed = buildUploadSongTitleUpdate(latestDrafts.current, current);
            const payload = Object.fromEntries(Object.entries(changed).filter(([field]) => dirtyFields.current.has(field as UploadSongFieldName))) as Partial<DraftTitles>;
            const snapshot = {...revisions.current};
            // Unchanged dirty fields (including trimmed reverts) are already saved.
            const acknowledged = Object.fromEntries(Array.from(dirtyFields.current).map((field) => [field, latestDrafts.current[field].trim()])) as Partial<DraftTitles>;
            setSaveState("saving");
            setSaveMessage("Saving track titles");
            try {
                if (Object.keys(payload).length) await saveProduct({id: productId, changes: payload});
                acknowledgeTitles(acknowledged, snapshot);
            } catch {
                setSaveState("failed");
                setSaveMessage("Save failed. Your draft is still here.");
            }
        });
    }, [canSave, productId, productState, client, saveProduct, runOperation, acknowledgeTitles]);

    useEffect(() => {
        const next = {...latestDrafts.current};
        for (const slot of UPLOAD_SONG_SLOTS) {
            if (!dirtyFields.current.has(slot.field)) next[slot.field] = productState[slot.field] || "";
        }
        latestDrafts.current = next;
        setDraftTitles(next);
    }, [productState]);

    useEffect(() => {
        if (saveState !== "dirty" || !canSave) return;
        autosaveTimer.current = window.setTimeout(() => {void saveTitleChanges();}, AUTOSAVE_DELAY);
        return () => window.clearTimeout(autosaveTimer.current);
    }, [draftTitles, saveState, canSave, saveTitleChanges]);

    const saveSingleTitle = async (slot: UploadSongSlotDefinition, _value: string) => {
        await runOperation(async () => {
            const value = latestDrafts.current[slot.field].trim();
            const error = validateSongTitle(value);
            if (error) {
                setSaveState("failed");
                setSaveMessage(error);
                return;
            }
            const snapshot = {...revisions.current};
            setSaveState("saving");
            setSaveMessage("Saving track title");
            try {
                await saveProduct({id: productId, changes: {[slot.field]: value}});
                acknowledgeTitles({[slot.field]: value}, snapshot);
            } catch {
                setSaveState("failed");
                setSaveMessage("The track uploaded, but its title could not be saved. Your draft is still here.");
            }
        });
    };

    const confirmRemove = async () => {
        if (!removeSlot || removeState === "removing") return;
        const slot = removeSlot;
        setRemoveState("removing");
        setRemoveError("");
        await runOperation(async () => {
            try {
                await deleteObject(ref(storage, getUploadSongStoragePath(productId, slot))).catch((error) => {
                    if (error?.code !== "storage/object-not-found") throw error;
                });
                // Storage deletion is real even if the subsequent title write fails.
                await cacheUploadSongMetadata(client, productId, slot.id, {exists: false, error: "missing"});
                await saveProduct({id: productId, changes: {[slot.field]: ""}});
                acknowledgeTitles({[slot.field]: ""}, {...revisions.current});
                setRemoveSlot(null);
                setRemoveState("idle");
                if (!dirtyFields.current.size) setSaveMessage("Track removed");
            } catch {
                // Query failures retain the previous known metadata; never claim deletion on a network error.
                await client.fetchQuery({...uploadSongMetadataOptions(productId, slot), staleTime: 0}).catch(() => undefined);
                setRemoveState("failed");
                setRemoveError("Removal did not complete. Check the slot state and try again.");
            }
        });
    };

    return (
        <PageShell bleed className="upload-files-editor-shell upload-songs-editor-shell" sx={{py: 0}}>
            <Box className="upload-files-editor-layout upload-songs-editor-layout">
                <aside className="upload-files-editor-sidebar" aria-label="Upload Songs editor navigation">
                    <FlexPayzLogo className="business-editor-logo"/>
                    <div className="upload-files-editor-icon upload-songs-editor-icon" aria-hidden="true"><MusicNoteRoundedIcon/></div>
                    <p className="workspace-sidebar-kicker">{productState.name || "FlexPayz product"}</p>
                    <h2>Upload Songs</h2>
                    <nav>
                        <Link to={`/manage-device?product_id=${productId}`}>Overview</Link>
                        <Link to={`/manage-device?product_id=${productId}&tab=content`}>Content</Link>
                        <a className="is-active" href="#upload-songs-editor">Upload Songs <ArrowForwardRoundedIcon fontSize="small"/></a>
                        <Link to={`/manage-device?product_id=${productId}&tab=settings`}>Settings</Link>
                    </nav>
                    <div className="upload-files-count-card">
                        <strong>{readyCount} / 3</strong>
                        <span>{readyCount === 1 ? "One track ready" : `${readyCount} tracks ready`}</span>
                    </div>
                    <div className="business-autosave-card" aria-live="polite">
                        <strong>{saveState === "failed" ? "Needs attention" : "Autosave on"}</strong>
                        <span>{saveMessage}</span>
                    </div>
                </aside>

                <main id="upload-songs-editor" className="upload-files-editor-main">
                    <header className="business-editor-header">
                        <div className="business-editor-topbar">
                            <FlexPayzLogo className="business-editor-header-logo"/>
                            <BackButton aria-label="Back to device workspace" onClick={() => navigate(`/manage-device?product_id=${productId}`)}/>
                        </div>
                        <div className="business-editor-title">
                            <p className="business-kicker">UPLOAD SONGS SETTINGS</p>
                            <h1><span className="desktop-heading">Curate the audio experience</span><span className="mobile-heading">Build your audio collection</span></h1>
                            <p>Upload, title, test, replace or remove up to three audio tracks.</p>
                        </div>
                        <div className={`business-save-pill ${saveState}`} aria-live="polite">
                            {saveState === "saving" ? <CircularProgress size={16} color="inherit"/> : saveState === "saved" ? <CheckRoundedIcon fontSize="small"/> : null}
                            <span>{readyCount} of 3 ready</span>
                        </div>
                    </header>

                    <form className="upload-files-form upload-songs-form" onSubmit={saveTitleChanges}>
                        <section className="upload-files-section">
                            <p className="business-kicker">AUDIO SLOTS</p>
                            <p>Each slot becomes one track in the public player.</p>
                            <div className="upload-files-slot-list">
                                {UPLOAD_SONG_SLOTS.map((slot) => (
                                    <UploadSongSlotCard
                                        key={slot.id}
                                        slot={slot}
                                        productId={productId || ""}
                                        title={draftTitles[slot.field]}
                                        savedTitle={productState[slot.field]}
                                        metadataState={metadataBySlot[slot.id]}
                                        onTitleChange={(value) => setDraftTitle(slot.field, value)}
                                        onMetadataChange={(metadata) => cacheUploadSongMetadata(client, productId, slot.id, metadata)}
                                        onUploadNamed={saveSingleTitle}
                                        onRemove={() => {
                                            setRemoveSlot(slot);
                                            setRemoveState("idle");
                                            setRemoveError("");
                                        }}
                                    />
                                ))}
                            </div>
                        </section>

                        <section className="upload-files-publishing">
                            <div>
                                <p className="business-kicker">PUBLIC PLAYER</p>
                                <strong>Ready tracks appear in slot order; visitors start playback themselves.</strong>
                            </div>
                            <span>AUDIO ONLY</span>
                            <span>FIXED ORDER</span>
                        </section>

                        <div className="business-save-bar" aria-live="polite">
                            <span>{readyCount === 1 ? "One track is ready to publish" : `${readyCount} tracks are ready to publish`} <small>{saveMessage}</small></span>
                            <AppButton type="submit" variant="contained" disabled={!canSave} endIcon={saveState === "saving" ? <CircularProgress size={18} color="inherit"/> : <ArrowForwardRoundedIcon/>}>
                                Save changes
                            </AppButton>
                        </div>
                    </form>
                </main>
            </Box>

            <RemoveSongDialog
                slot={removeSlot}
                title={removeSlot ? draftTitles[removeSlot.field] || removeSlot.label : ""}
                state={removeState}
                error={removeError}
                onClose={() => {
                    if (removeState !== "removing") setRemoveSlot(null);
                }}
                onConfirm={confirmRemove}
            />
        </PageShell>
    );
}

function UploadSongSlotCard({
    slot,
    productId,
    title,
    savedTitle,
    metadataState,
    onTitleChange,
    onMetadataChange,
    onUploadNamed,
    onRemove,
}: {
    slot: UploadSongSlotDefinition;
    productId: string;
    title: string;
    savedTitle: string;
    metadataState: UploadSongMetadataState;
    onTitleChange(value: string): void;
    onMetadataChange(metadata: UploadSongMetadataState): Promise<void>;
    onUploadNamed(slot: UploadSongSlotDefinition, value: string): Promise<void>;
    onRemove(): void;
}) {
    const storagePath = productId ? getUploadSongStoragePath(productId, slot) : "";
    const {state, upload, cancel, retry, reset} = useResumableFileUpload({storagePath, validateFile: validateAudioFile});
    const latestTitle = useRef(title);
    latestTitle.current = title;
    const hasStorageFile = metadataState.exists;
    const hasSavedTitle = Boolean(savedTitle?.trim());
    const titleError = hasStorageFile ? validateSongTitle(title) : null;
    const originalName = metadataState.metadata?.customMetadata?.originalName || metadataState.metadata?.name || savedTitle || slot.label;
    const typeLabel = getAudioTypeLabel(originalName, metadataState.metadata?.contentType);
    const fileState: UploadedFileState = {
        displayName: savedTitle,
        originalName,
        sizeLabel: metadataState.metadata?.size ? formatFileSize(metadataState.metadata.size) : typeLabel,
        typeLabel,
        status: hasStorageFile ? "ready" : hasSavedTitle ? "missing" : "empty",
        errorMessage: metadataState.error === "missing" && hasSavedTitle ? "Track unavailable. Replace or remove this slot." : undefined,
    };

    const startUpload = async (file: File) => {
        if (!productId) return;
        const contentType = file.type || getContentTypeFromName(file.name);
        const metadata = await upload(file, {
            contentType,
            customMetadata: {originalName: file.name},
        });
        if (!metadata) return;
        await onMetadataChange({exists: true, metadata});
        const nextTitle = latestTitle.current.trim() || file.name.replace(/\.[^/.]+$/, "");
        onTitleChange(nextTitle);
        if (!latestTitle.current.trim()) {
            await onUploadNamed(slot, nextTitle);
        }
    };

    return (
        <article className={`upload-files-slot-card upload-songs-slot-card ${metadataState.error === "missing" && hasSavedTitle ? "is-missing" : ""}`}>
            <div className="upload-files-slot-header upload-songs-slot-header">
                <span className="upload-files-pdf-icon upload-songs-note-icon" aria-hidden="true"><MusicNoteRoundedIcon fontSize="small"/></span>
                <div>
                    <p className="business-kicker">{slot.label} · {hasStorageFile ? "READY" : state.status === "uploading" ? "UPLOADING" : hasSavedTitle ? "UNAVAILABLE" : "EMPTY"}</p>
                    <strong>{originalName}</strong>
                    <small>{typeLabel} · {fileState.sizeLabel}</small>
                </div>
                {hasStorageFile ? <button className="upload-songs-play-preview" type="button" aria-label={`Preview ${title || slot.label}`}><PlayArrowRoundedIcon fontSize="small"/></button> : null}
            </div>

            <div className="upload-songs-waveform" aria-hidden="true">
                {Array.from({length: 24}).map((_, index) => <span key={index} style={{"--wave-height": `${28 + ((index * 13) % 34)}%`} as CSSProperties}/>)}
            </div>

            {hasStorageFile && (
                <TextField
                    label="Track title"
                    value={title}
                    onChange={(event) => onTitleChange(event.target.value)}
                    error={Boolean(titleError)}
                    helperText={titleError || "This title appears in the public player."}
                    fullWidth
                    size="small"
                    inputProps={{maxLength: 80}}
                />
            )}

            <FileUploadField
                id={`upload-${slot.id}`}
                label={`${slot.label} audio upload`}
                accept={AUDIO_ACCEPT}
                maxSizeBytes={AUDIO_MAX_SIZE_BYTES}
                emptyTitle="Drop an audio file here"
                emptyDescription="or choose one from your device"
                acceptedFormatLabel="Audio files"
                file={fileState}
                uploadState={state}
                disabled={!productId}
                onSelect={startUpload}
                onReplace={startUpload}
                onCancel={cancel}
                onRetry={async () => {
                    const metadata = await retry();
                    if (metadata) {
                        await onMetadataChange({exists: true, metadata});
                        const nextTitle = latestTitle.current.trim() || state.fileName.replace(/\.[^/.]+$/, "") || metadata.customMetadata?.originalName || slot.label;
                        onTitleChange(nextTitle);
                        if (!latestTitle.current.trim()) {
                            await onUploadNamed(slot, nextTitle);
                        }
                        reset();
                    }
                }}
                onRemove={hasSavedTitle || hasStorageFile ? onRemove : undefined}
                helperText={`Accepted formats: MP3, M4A or WAV · Maximum ${formatFileSize(AUDIO_MAX_SIZE_BYTES)}`}
            />
        </article>
    );
}

function RemoveSongDialog({
    slot,
    title,
    state,
    error,
    onClose,
    onConfirm,
}: {
    slot: UploadSongSlotDefinition | null;
    title: string;
    state: "idle" | "removing" | "failed";
    error: string;
    onClose(): void;
    onConfirm(): void;
}) {
    return (
        <Dialog open={Boolean(slot)} onClose={onClose} className="upload-files-remove-dialog">
            <DialogTitle>Remove “{title.trim() || slot?.label}”?</DialogTitle>
            <DialogContent>
                <p>The track disappears from the public playlist. Its slot becomes available again.</p>
                {error && <div className="upload-files-remove-error" role="alert"><WarningAmberRoundedIcon fontSize="small"/>{error}</div>}
            </DialogContent>
            <DialogActions>
                <AppButton variant="outlined" onClick={onClose} disabled={state === "removing"}>Cancel</AppButton>
                <AppButton variant="contained" color="error" onClick={onConfirm} disabled={state === "removing"}>
                    {state === "removing" ? <CircularProgress size={18} color="inherit"/> : "Remove track"}
                </AppButton>
            </DialogActions>
        </Dialog>
    );
}

function UploadSongsEditorState({state, onRetry}: {state: PageStatus; onRetry?: () => void}) {
    return (
        <PageShell bleed className="upload-files-editor-shell upload-songs-editor-shell">
            <div className="business-editor-state" role={state === "loading" ? undefined : "alert"}>
                {state === "loading" ? (
                    <LoadingPanel text="Loading audio editor"/>
                ) : (
                    <>
                        <FlexPayzLogo/>
                        <h1>{state === "not-found" ? "Device not found" : "Upload Songs unavailable"}</h1>
                        <p>Return to My Devices and try again.</p>
                        {state === "error" && <AppButton onClick={onRetry}>Retry</AppButton>}
                    </>
                )}
            </div>
        </PageShell>
    );
}

function getDraftTitles(product: Product): DraftTitles {
    return {
        song1: product.song1 || "",
        song2: product.song2 || "",
        song3: product.song3 || "",
    };
}
