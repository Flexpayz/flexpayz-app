import {useQueries, useQueryClient} from "@tanstack/react-query";
import {Link} from "react-router-dom";
import {deviceKeys, useManagedProduct, useUpdateManagedProduct} from "../query/devices";
import {cacheUploadFileMetadata, uploadFileMetadataOptions} from "../query/uploadFiles";
import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {Alert, Box, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField} from "@mui/material";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import DescriptionRoundedIcon from "@mui/icons-material/DescriptionRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import {deleteObject, ref} from "firebase/storage";
import {useLocation, useNavigate} from "react-router";
import {storage} from "../App";
import type {Product} from "../firestore/schema/products";
import {FileUploadField, UploadedFileState} from "./file-upload-field";
import {AppButton, BackButton, FlexPayzLogo, LoadingPanel, PageShell} from "./design-system";
import {useResumableFileUpload} from "../useResumableFileUpload";
import {
    PDF_ACCEPT,
    PDF_MAX_SIZE_BYTES,
    UPLOAD_FILE_SLOTS,
    UploadFileFieldName,
    UploadFileMetadataState,
    UploadFileSlotDefinition,
    UploadFileSlotId,
    buildUploadFileNameUpdate,
    formatFileSize,
    getReadyUploadFileDocuments,
    getUploadFileStoragePath,
    validateDisplayName,
    validatePdfFile,
} from "../upload-files";
import "../Pages/manager.css";

type SaveState = "idle" | "dirty" | "saving" | "saved" | "failed";
type PageStatus = "loading" | "ready" | "not-found" | "error";
type MetadataBySlot = Record<UploadFileSlotId, UploadFileMetadataState>;
type DraftNames = Record<UploadFileFieldName, string>;

const AUTOSAVE_DELAY = 1200;

export function UploadFileSettingsWrapper() {
    const {search} = useLocation();
    const productId = new URLSearchParams(search).get('product_id') || '';
    const product = useManagedProduct(productId);
    const shownProduct = useRef('');
    const metadata = useQueries({queries: UPLOAD_FILE_SLOTS.map((slot) => ({
        ...uploadFileMetadataOptions(productId, slot), enabled: Boolean(product.data),
    }))});
    const retry = () => {
        void product.refetch();
        metadata.forEach((query) => {if (product.data) void query.refetch();});
    };
    if (!productId || product.data === null) return <UploadFileEditorState state="not-found"/>;
    if (!product.data) return <UploadFileEditorState state={product.isError ? "error" : "loading"} onRetry={retry}/>;
    if (metadata.some((query) => query.isPending) && shownProduct.current !== productId) return <UploadFileEditorState state="loading"/>;
    shownProduct.current = productId;
    const metadataBySlot = Object.fromEntries(UPLOAD_FILE_SLOTS.map((slot, index) => [
        slot.id, metadata[index].data || {exists: false, error: "unavailable"},
    ])) as MetadataBySlot;
    return <>
        {(product.isError || metadata.some((query) => query.isError)) && <Alert severity="error">
            Some document data could not be refreshed. Your drafts are still here.
            <AppButton onClick={retry}>Retry</AppButton>
        </Alert>}
        <UploadFileSettings key={productId} productId={productId} productState={product.data} metadataBySlot={metadataBySlot}/>
    </>;
}

export function UploadFileSettings({productId, productState, metadataBySlot}: {
    productId: string;
    productState: Product;
    metadataBySlot: MetadataBySlot;
}) {
    const navigate = useNavigate();
    const client = useQueryClient();
    const {mutateAsync: saveProduct} = useUpdateManagedProduct();
    const [draftNames, setDraftNames] = useState<DraftNames>(() => getDraftNames(productState));
    const [saveState, setSaveState] = useState<SaveState>("idle");
    const [saveMessage, setSaveMessage] = useState("Autosave on");
    const [removeSlot, setRemoveSlot] = useState<UploadFileSlotDefinition | null>(null);
    const [removeState, setRemoveState] = useState<"idle" | "removing" | "failed">("idle");
    const [removeError, setRemoveError] = useState("");
    const autosaveTimer = useRef<number | undefined>();

    const latestDrafts = useRef(draftNames);
    const dirtyFields = useRef(new Set<UploadFileFieldName>());
    const revisions = useRef<Record<UploadFileFieldName, number>>({filename1: 0, filename2: 0, filename3: 0});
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

    const readyDocuments = useMemo(() => getReadyUploadFileDocuments(productState, productId, metadataBySlot), [metadataBySlot, productId, productState]);
    const readyCount = readyDocuments.length;
    const hasInvalidReadyName = UPLOAD_FILE_SLOTS.some((slot) => metadataBySlot[slot.id].exists && Boolean(validateDisplayName(draftNames[slot.field])));
    const canSave = !isWorking && !hasInvalidReadyName;

    const setDraftName = (field: UploadFileFieldName, value: string) => {
        dirtyFields.current.add(field);
        revisions.current[field] += 1;
        latestDrafts.current = {...latestDrafts.current, [field]: value};
        setDraftNames(latestDrafts.current);
        if (!pendingOperations.current) {
            setSaveState("dirty");
            setSaveMessage("Unsaved display names");
        }
    };

    const acknowledgeNames = useCallback((payload: Partial<DraftNames>, savedRevisions: Record<UploadFileFieldName, number>) => {
        const next = {...latestDrafts.current};
        for (const slot of UPLOAD_FILE_SLOTS) {
            if (slot.field in payload && revisions.current[slot.field] === savedRevisions[slot.field]) {
                dirtyFields.current.delete(slot.field);
                next[slot.field] = payload[slot.field] || "";
            }
        }
        latestDrafts.current = next;
        setDraftNames(next);
        const hasDrafts = dirtyFields.current.size > 0;
        setSaveState(hasDrafts ? "dirty" : "saved");
        setSaveMessage(hasDrafts ? "Unsaved display names" : "Document names saved");
    }, []);

    const saveNameChanges = useCallback(async (event?: FormEvent) => {
        event?.preventDefault();
        window.clearTimeout(autosaveTimer.current);
        if (pendingOperations.current) return;
        if (!canSave) {
            setSaveState("failed");
            setSaveMessage("Fix display names before saving.");
            return;
        }
        await runOperation(async () => {
            const current = client.getQueryData<Product>(deviceKeys.product(productId)) || productState;
            const changed = buildUploadFileNameUpdate(latestDrafts.current, current);
            const payload = Object.fromEntries(Object.entries(changed).filter(([field]) => dirtyFields.current.has(field as UploadFileFieldName))) as Partial<DraftNames>;
            const snapshot = {...revisions.current};
            // Unchanged dirty fields (including trimmed reverts) are already saved.
            const acknowledged = Object.fromEntries(Array.from(dirtyFields.current).map((field) => [field, latestDrafts.current[field].trim()])) as Partial<DraftNames>;
            setSaveState("saving");
            setSaveMessage("Saving document names");
            try {
                if (Object.keys(payload).length) await saveProduct({id: productId, changes: payload});
                acknowledgeNames(acknowledged, snapshot);
            } catch {
                setSaveState("failed");
                setSaveMessage("Save failed. Your draft is still here.");
            }
        });
    }, [canSave, productId, productState, client, saveProduct, runOperation, acknowledgeNames]);

    useEffect(() => {
        const next = {...latestDrafts.current};
        for (const slot of UPLOAD_FILE_SLOTS) {
            if (!dirtyFields.current.has(slot.field)) next[slot.field] = productState[slot.field] || "";
        }
        latestDrafts.current = next;
        setDraftNames(next);
    }, [productState]);

    useEffect(() => {
        if (saveState !== "dirty" || !canSave) return;
        autosaveTimer.current = window.setTimeout(() => {void saveNameChanges();}, AUTOSAVE_DELAY);
        return () => window.clearTimeout(autosaveTimer.current);
    }, [draftNames, saveState, canSave, saveNameChanges]);

    const saveSingleName = async (slot: UploadFileSlotDefinition, _value: string) => {
        await runOperation(async () => {
            const value = latestDrafts.current[slot.field].trim();
            const error = validateDisplayName(value);
            if (error) {
                setSaveState("failed");
                setSaveMessage(error);
                return;
            }
            const snapshot = {...revisions.current};
            setSaveState("saving");
            setSaveMessage("Saving document name");
            try {
                await saveProduct({id: productId, changes: {[slot.field]: value}});
                acknowledgeNames({[slot.field]: value}, snapshot);
            } catch {
                setSaveState("failed");
                setSaveMessage("The document uploaded, but its name could not be saved. Your draft is still here.");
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
                await deleteObject(ref(storage, getUploadFileStoragePath(productId, slot))).catch((error) => {
                    if (error?.code !== "storage/object-not-found") throw error;
                });
                // Storage deletion is real even if the subsequent name write fails.
                await cacheUploadFileMetadata(client, productId, slot.id, {exists: false, error: "missing"});
                await saveProduct({id: productId, changes: {[slot.field]: ""}});
                acknowledgeNames({[slot.field]: ""}, {...revisions.current});
                setRemoveSlot(null);
                setRemoveState("idle");
                if (!dirtyFields.current.size) setSaveMessage("Document removed");
            } catch {
                // Query failures retain the previous known metadata; never claim deletion on a network error.
                await client.fetchQuery({...uploadFileMetadataOptions(productId, slot), staleTime: 0}).catch(() => undefined);
                setRemoveState("failed");
                setRemoveError("Removal did not complete. Check the slot state and try again.");
            }
        });
    };

    return (
        <PageShell bleed className="upload-files-editor-shell" sx={{py: 0}}>
            <Box className="upload-files-editor-layout">
                <aside className="upload-files-editor-sidebar" aria-label="Upload Files editor navigation">
                    <FlexPayzLogo className="business-editor-logo"/>
                    <div className="upload-files-editor-icon" aria-hidden="true">PDF</div>
                    <p className="workspace-sidebar-kicker">{productState.name || "FlexPayz product"}</p>
                    <h2>Upload Files</h2>
                    <nav>
                        <Link to={`/manage-device?product_id=${productId}`}>Overview</Link>
                        <Link to={`/manage-device?product_id=${productId}&tab=content`}>Content</Link>
                        <a className="is-active" href="#upload-files-editor">Upload Files <ArrowForwardRoundedIcon fontSize="small"/></a>
                        <Link to={`/manage-device?product_id=${productId}&tab=settings`}>Settings</Link>
                    </nav>
                    <div className="upload-files-count-card">
                        <strong>{readyCount} / 3</strong>
                        <span>{readyCount === 1 ? "One file ready" : `${readyCount} files ready`}</span>
                    </div>
                    <div className="business-autosave-card" aria-live="polite">
                        <strong>{saveState === "failed" ? "Needs attention" : "Autosave on"}</strong>
                        <span>{saveMessage}</span>
                    </div>
                </aside>

                <main id="upload-files-editor" className="upload-files-editor-main">
                    <header className="business-editor-header">
                        <div className="business-editor-topbar">
                            <FlexPayzLogo className="business-editor-header-logo"/>
                            <BackButton aria-label="Back to device workspace" onClick={() => navigate(`/manage-device?product_id=${productId}`)}/>
                        </div>
                        <div className="business-editor-title">
                            <p className="business-kicker">UPLOAD FILES SETTINGS</p>
                            <h1><span className="desktop-heading">Manage shared documents</span><span className="mobile-heading">Share useful documents</span></h1>
                            <p>Upload, rename, replace or remove up to three PDF documents.</p>
                        </div>
                        <div className={`business-save-pill ${saveState}`} aria-live="polite">
                            {saveState === "saving" ? <CircularProgress size={16} color="inherit"/> : saveState === "saved" ? <CheckRoundedIcon fontSize="small"/> : null}
                            <span>{readyCount} of 3 ready</span>
                        </div>
                    </header>

                    <form className="upload-files-form" onSubmit={saveNameChanges}>
                        <section className="upload-files-section">
                            <p className="business-kicker">DOCUMENT SLOTS</p>
                            <p>Each slot becomes one public download card.</p>
                            <div className="upload-files-slot-list">
                                {UPLOAD_FILE_SLOTS.map((slot) => (
                                    <UploadFileSlotCard
                                        key={slot.id}
                                        slot={slot}
                                        productId={productId || ""}
                                        displayName={draftNames[slot.field]}
                                        savedDisplayName={productState[slot.field]}
                                        metadataState={metadataBySlot[slot.id]}
                                        onDisplayNameChange={(value) => setDraftName(slot.field, value)}
                                        onMetadataChange={(metadata) => cacheUploadFileMetadata(client, productId, slot.id, metadata)}
                                        onUploadNamed={saveSingleName}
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
                                <p className="business-kicker">PUBLIC PAGE</p>
                                <strong>Only uploaded files with a display name are shown.</strong>
                            </div>
                            <span>PDF ONLY</span>
                            <span>FIXED ORDER</span>
                        </section>

                        <div className="business-save-bar" aria-live="polite">
                            <span>{readyCount === 1 ? "One document is ready to publish" : `${readyCount} documents are ready to publish`} <small>{saveMessage}</small></span>
                            <AppButton type="submit" variant="contained" disabled={!canSave} endIcon={saveState === "saving" ? <CircularProgress size={18} color="inherit"/> : <ArrowForwardRoundedIcon/>}>
                                Save changes
                            </AppButton>
                        </div>
                    </form>
                </main>
            </Box>

            <RemoveFileDialog
                slot={removeSlot}
                displayName={removeSlot ? draftNames[removeSlot.field] || removeSlot.label : ""}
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

function UploadFileSlotCard({
    slot,
    productId,
    displayName,
    savedDisplayName,
    metadataState,
    onDisplayNameChange,
    onMetadataChange,
    onUploadNamed,
    onRemove,
}: {
    slot: UploadFileSlotDefinition;
    productId: string;
    displayName: string;
    savedDisplayName: string;
    metadataState: UploadFileMetadataState;
    onDisplayNameChange(value: string): void;
    onMetadataChange(metadata: UploadFileMetadataState): Promise<void>;
    onUploadNamed(slot: UploadFileSlotDefinition, value: string): Promise<void>;
    onRemove(): void;
}) {
    const storagePath = productId ? getUploadFileStoragePath(productId, slot) : "";
    const {state, upload, cancel, retry, reset} = useResumableFileUpload({storagePath, validateFile: validatePdfFile});
    const latestDisplayName = useRef(displayName);
    latestDisplayName.current = displayName;
    const hasStorageFile = metadataState.exists;
    const hasSavedName = Boolean(savedDisplayName?.trim());
    const nameError = hasStorageFile ? validateDisplayName(displayName) : null;
    const fileState: UploadedFileState = {
        displayName: savedDisplayName,
        originalName: metadataState.metadata?.customMetadata?.originalName || metadataState.metadata?.name || savedDisplayName || slot.label,
        sizeLabel: metadataState.metadata?.size ? formatFileSize(metadataState.metadata.size) : "PDF",
        typeLabel: "PDF",
        status: hasStorageFile ? "ready" : hasSavedName ? "missing" : "empty",
        errorMessage: metadataState.error === "missing" && hasSavedName ? "File unavailable. Replace or remove this slot." : undefined,
    };

    const startUpload = async (file: File) => {
        if (!productId) return;
        const metadata = await upload(file, {
            contentType: "application/pdf",
            customMetadata: {originalName: file.name},
        });
        if (!metadata) return;
        await onMetadataChange({exists: true, metadata});
        const nextDisplayName = latestDisplayName.current.trim() || file.name;
        onDisplayNameChange(nextDisplayName);
        if (!latestDisplayName.current.trim()) {
            await onUploadNamed(slot, nextDisplayName);
        }
    };

    return (
        <article className={`upload-files-slot-card ${metadataState.error === "missing" && hasSavedName ? "is-missing" : ""}`}>
            <div className="upload-files-slot-header">
                <span className="upload-files-pdf-icon" aria-hidden="true"><DescriptionRoundedIcon fontSize="small"/></span>
                <div>
                    <p className="business-kicker">{slot.label} · {hasStorageFile ? "READY" : state.status === "uploading" ? "UPLOADING" : hasSavedName ? "UNAVAILABLE" : "EMPTY"}</p>
                    <strong>{fileState.originalName}</strong>
                    <small>PDF · {fileState.sizeLabel}</small>
                </div>
                {hasStorageFile && <em>READY</em>}
            </div>

            {hasStorageFile && (
                <TextField
                    label="Display name"
                    value={displayName}
                    onChange={(event) => onDisplayNameChange(event.target.value)}
                    error={Boolean(nameError)}
                    helperText={nameError || "This name appears on the public page."}
                    fullWidth
                    size="small"
                    inputProps={{maxLength: 80}}
                />
            )}

            <FileUploadField
                id={`upload-${slot.id}`}
                label={`${slot.label} PDF upload`}
                accept={PDF_ACCEPT}
                maxSizeBytes={PDF_MAX_SIZE_BYTES}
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
                        const nextDisplayName = latestDisplayName.current.trim() || state.fileName || metadata.customMetadata?.originalName || slot.label;
                        onDisplayNameChange(nextDisplayName);
                        if (!latestDisplayName.current.trim()) {
                            await onUploadNamed(slot, nextDisplayName);
                        }
                        reset();
                    }
                }}
                onRemove={hasSavedName || hasStorageFile ? onRemove : undefined}
                helperText={`Accepted format: PDF document · Maximum ${formatFileSize(PDF_MAX_SIZE_BYTES)}`}
            />
        </article>
    );
}

function RemoveFileDialog({
    slot,
    displayName,
    state,
    error,
    onClose,
    onConfirm,
}: {
    slot: UploadFileSlotDefinition | null;
    displayName: string;
    state: "idle" | "removing" | "failed";
    error: string;
    onClose(): void;
    onConfirm(): void;
}) {
    return (
        <Dialog open={Boolean(slot)} onClose={onClose} className="upload-files-remove-dialog">
            <DialogTitle>Remove “{displayName.trim() || slot?.label}”?</DialogTitle>
            <DialogContent>
                <p>This removes the document from the public page. The empty slot can be used again.</p>
                {error && <div className="upload-files-remove-error" role="alert"><WarningAmberRoundedIcon fontSize="small"/>{error}</div>}
            </DialogContent>
            <DialogActions>
                <AppButton variant="outlined" onClick={onClose} disabled={state === "removing"}>Cancel</AppButton>
                <AppButton variant="contained" color="error" onClick={onConfirm} disabled={state === "removing"}>
                    {state === "removing" ? <CircularProgress size={18} color="inherit"/> : "Remove file"}
                </AppButton>
            </DialogActions>
        </Dialog>
    );
}

function UploadFileEditorState({state, onRetry}: {state: PageStatus; onRetry?: () => void}) {
    return (
        <PageShell bleed className="upload-files-editor-shell">
            <div className="business-editor-state" role={state === "loading" ? undefined : "alert"}>
                {state === "loading" ? (
                    <LoadingPanel text="Loading document editor"/>
                ) : (
                    <>
                        <FlexPayzLogo/>
                        <h1>{state === "not-found" ? "Device not found" : "Upload Files unavailable"}</h1>
                        <p>Return to My Devices and try again.</p>
                        {state === "error" && <AppButton onClick={onRetry}>Retry</AppButton>}
                    </>
                )}
            </div>
        </PageShell>
    );
}

function getDraftNames(product: Product): DraftNames {
    return {
        filename1: product.filename1 || "",
        filename2: product.filename2 || "",
        filename3: product.filename3 || "",
    };
}
