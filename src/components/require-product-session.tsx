import {useQueryClient} from "@tanstack/react-query";
import {deviceKeys} from "../query/keys";
import {DeviceQueryProvider} from "../query/client";
import {useEffect, useState} from "react";
import {getAuth, onAuthStateChanged} from "firebase/auth";
import {Navigate, Outlet, useLocation} from "react-router";
import {firebaseApp} from "../firebase";
import {createLoginPath, getRequestedPath} from "../admin/returnTo";
import {LoadingPanel} from "./design-system/LoadingPanel";
import "./require-product-session.css";

export function RequireProductSession() {
    // Undefined means Firebase has not finished restoring the browser session.
    const [userId, setUserId] = useState<string | null | undefined>(undefined);
    const location = useLocation();

    useEffect(() => onAuthStateChanged(
        getAuth(firebaseApp),
        (user) => setUserId(user?.uid ?? null),
        (error) => {
            const code = (error as {code?: unknown}).code;
            console.error("[FlexPayz auth] Session restoration failed", {errorCode: typeof code === "string" ? code : "unknown"});
            setUserId(null);
        },
    ), []);

    if (userId === undefined) return (
        <div className="product-session-loading-page">
            <LoadingPanel text="Restoring your session"/>
        </div>
    );
    if (userId === null) return <Navigate to={createLoginPath(getRequestedPath(location))} replace/>;
    return <DeviceQueryProvider key={userId} userId={userId}><DeviceSessionRoutes/></DeviceQueryProvider>;
}


function DeviceSessionRoutes() {
    const client = useQueryClient();
    const {pathname} = useLocation();
    useEffect(() => {
        // Editors still write through their existing repositories. Mark these
        // caches stale on entry so browser-back navigation revalidates their saves.
        if (pathname.startsWith('/manage-device/') && pathname !== '/manage-device/business-card' && pathname !== '/manage-device/custom-link' && pathname !== '/manage-device/upload-files' && pathname !== '/manage-device/upload-video' && pathname !== '/manage-device/baby-journal' && pathname !== '/manage-device/adult-journal' && pathname !== '/manage-device/upload-songs' && pathname !== '/manage-device/shared-contacts' && pathname !== '/manage-device/animal-tag') {
            void client.invalidateQueries({queryKey: deviceKeys.lists, refetchType: 'none'});
            void client.invalidateQueries({queryKey: deviceKeys.products, refetchType: 'none'});
        }
    }, [client, pathname]);
    return <Outlet/>;
}
