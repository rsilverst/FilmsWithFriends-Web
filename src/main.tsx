import { StrictMode, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  addDoc,
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { FirebaseError } from "firebase/app";
import { auth, db, firebaseConfigured } from "./firebase";
import { getTitleDetails, searchTitles, similarTitles, tmdbImage, trendingTitles } from "./tmdb";
import {
  persistWatchRegion,
  preferredWatchRegion,
  providersForRegion,
  regionDisplayName,
  regionOptions,
  type ProviderAvailability,
  type WatchOffer,
} from "./watch-providers";
import type {
  Group,
  HiddenItem,
  Invite,
  MemberProfile,
  Recommendation,
  TmdbDetails,
  TmdbSearchResult,
} from "./types";
import "./styles.css";

type Notice = { kind: "success" | "error"; message: string } | null;

function profileFor(user: User): MemberProfile {
  return {
    displayName: user.displayName || user.email?.split("@")[0] || "Friend",
    photoUrl: user.photoURL || "",
  };
}

function asGroup(id: string, data: Record<string, unknown>): Group {
  return {
    id,
    name: typeof data.name === "string" ? data.name : "Untitled group",
    memberIds: Array.isArray(data.memberIds) ? data.memberIds.filter((value): value is string => typeof value === "string") : [],
    ownerId: typeof data.ownerId === "string" ? data.ownerId : "",
    memberProfiles: (data.memberProfiles as Record<string, MemberProfile> | undefined) || {},
  };
}

function asInvite(id: string, data: Record<string, unknown>): Invite {
  return {
    id,
    targetEmail: typeof data.targetEmail === "string" ? data.targetEmail : "",
    groupId: typeof data.groupId === "string" ? data.groupId : "",
    groupName: typeof data.groupName === "string" ? data.groupName : "A watchlist",
    inviterId: typeof data.inviterId === "string" ? data.inviterId : "",
  };
}

function asRecommendation(data: Record<string, unknown>): Recommendation {
  return {
    tmdbId: typeof data.tmdbId === "number" ? data.tmdbId : 0,
    mediaType: data.mediaType === "tv" ? "tv" : "movie",
    title: typeof data.title === "string" ? data.title : "Unknown title",
    overview: typeof data.overview === "string" ? data.overview : "",
    posterPath: typeof data.posterPath === "string" ? data.posterPath : "",
    addedBy: typeof data.addedBy === "string" ? data.addedBy : "",
    netScore: typeof data.netScore === "number" ? data.netScore : 0,
    upvoters: Array.isArray(data.upvoters) ? data.upvoters.filter((value): value is string => typeof value === "string") : [],
    downvoters: Array.isArray(data.downvoters) ? data.downvoters.filter((value): value is string => typeof value === "string") : [],
    addedAtTimestamp: typeof data.addedAtTimestamp === "number" ? data.addedAtTimestamp : 0,
  };
}

function asHiddenItem(data: Record<string, unknown>): HiddenItem {
  return {
    tmdbId: typeof data.tmdbId === "number" ? data.tmdbId : 0,
    title: typeof data.title === "string" ? data.title : "Unknown title",
    posterPath: typeof data.posterPath === "string" ? data.posterPath : "",
    mediaType: data.mediaType === "tv" ? "tv" : "movie",
    overview: typeof data.overview === "string" ? data.overview : "",
    hiddenAtTimestamp: typeof data.hiddenAtTimestamp === "number" ? data.hiddenAtTimestamp : 0,
  };
}

function titleOf(result: { title?: string; name?: string }) {
  return result.title || result.name || "Unknown title";
}

function formatDate(timestamp: number) {
  if (!timestamp) return "Recently added";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(new Date(timestamp));
}

function AppIcon({ className = "" }: { className?: string }) {
  return <img className={`app-icon ${className}`} src="/fwf-splash-icon.png" alt="" aria-hidden="true" />;
}

function Loading({ label = "Loading your watchlist…" }: { label?: string }) {
  return <div className="loading"><span className="spinner" aria-hidden="true" />{label}</div>;
}

function Poster({ path, title, size = "small" }: { path?: string; title: string; size?: "small" | "medium" }) {
  const source = tmdbImage(path, size);
  return source ? <img className="poster" src={source} alt={`${title} poster`} /> : <div className="poster poster-fallback" aria-label={`No poster for ${title}`}>FWF</div>;
}

function NoticeBanner({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  if (!notice) return null;
  return <button type="button" className={`notice ${notice.kind}`} onClick={onDismiss}>{notice.message}<span aria-hidden="true">×</span></button>;
}

function ConnectionRequired() {
  return <main className="auth-shell"><section className="auth-card connection-card">
    <div className="login-app-icon"><AppIcon /></div>
    <h1>Films With Friends</h1>
    <p>This web client is ready, but it needs the public configuration for the existing Firebase Web app and a browser-specific TMDB key.</p>
    <p className="subtle">Add those values to this project’s local <code>.env</code> file, then restart the app. No data has been created or changed.</p>
  </section></main>;
}

// Google's hosted sign-in page keeps its in-flight state in sessionStorage and
// dead-ends on a bare "Unable to save initial state" page when the browser forbids
// the write — typical of email apps' in-app browsers and strict privacy modes.
// This probe runs in the same browser context, so a failure here predicts that
// dead end and lets us swap it for guidance while the user is still on our page.
function sessionStorageBlocked() {
  try {
    sessionStorage.setItem("fwf-storage-probe", "1");
    sessionStorage.removeItem("fwf-storage-probe");
    return false;
  } catch {
    return true;
  }
}

const STORAGE_BLOCKED_MESSAGE = "Google sign-in needs session storage, which this browser is blocking. If this page opened inside an email app, open it in Safari or Chrome and try again.";

function signInErrorMessage(error: unknown) {
  const code = error instanceof FirebaseError ? error.code : "";
  if (code === "auth/missing-initial-state" || code === "auth/web-storage-unsupported") return STORAGE_BLOCKED_MESSAGE;
  if (code === "auth/popup-blocked") return "The browser blocked the Google sign-in window. Allow pop-ups for this site and try again.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "The Google sign-in window closed before finishing. Try again when you’re ready.";
  if (code === "auth/network-request-failed") return "Google sign-in couldn’t reach the network. Check your connection and try again.";
  return error instanceof Error ? error.message : "Google sign-in did not finish.";
}

function Login() {
  const [busy, setBusy] = useState(false);
  // Shown inside the card: the floating NoticeBanner only renders in the signed-in
  // shell, so notices raised from this screen were never visible.
  const [error, setError] = useState("");
  const beginSignIn = async () => {
    if (!auth) return;
    if (sessionStorageBlocked()) { setError(STORAGE_BLOCKED_MESSAGE); return; }
    setBusy(true);
    setError("");
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(auth, provider);
    } catch (issue) {
      setError(signInErrorMessage(issue));
    } finally {
      setBusy(false);
    }
  };
  return <main className="auth-shell"><section className="auth-card">
    <div className="login-app-icon"><AppIcon /></div>
    <h1>Films With Friends</h1>
    <p>Curate and vote on what to watch<br />next with your favorite people.</p>
    <button className="google-button" onClick={beginSignIn} disabled={busy}>
      {busy ? "Signing in…" : "Continue with Google"}
    </button>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <p className="subtle">Use the same Google account as your Android or iOS app to see your existing groups.</p>
  </section></main>;
}

function AppShell({ user, onNotice, children }: { user: User; onNotice: (notice: Notice) => void; children: ReactNode }) {
  const navigate = useNavigate();
  const profile = profileFor(user);
  const handleSignOut = async () => {
    if (!auth) return;
    await signOut(auth);
    navigate("/login");
  };
  return <div className="app-shell">
    <header className="topbar">
      <Link className="wordmark" to="/groups"><AppIcon /><span>Films With Friends</span></Link>
      <nav aria-label="Main navigation">
        <NavLink to="/groups">My Groups</NavLink>
        <NavLink to="/hidden-items">Hidden Items</NavLink>
      </nav>
      <div className="account-menu">
        <span className="account-avatar" aria-hidden="true">{profile.photoUrl ? <img src={profile.photoUrl} alt="" referrerPolicy="no-referrer" /> : <span className="avatar-fallback">{profile.displayName.slice(0, 1)}</span>}</span>
        <details className="account-dropdown">
          <summary aria-label="Open account menu">{profile.photoUrl ? <img src={profile.photoUrl} alt="" referrerPolicy="no-referrer" /> : <span className="avatar-fallback">{profile.displayName.slice(0, 1)}</span>}</summary>
          <div className="account-dropdown-menu"><button type="button" className="text-button" onClick={handleSignOut}>Sign Out</button></div>
        </details>
        <button type="button" className="text-button account-sign-out" onClick={handleSignOut}>Sign Out</button>
      </div>
    </header>
    <main className="page"><NoticeBanner notice={null} onDismiss={() => onNotice(null)} />{children}</main>
    <footer className="site-footer">
      <a className="tmdb-mark" href="https://www.themoviedb.org/" target="_blank" rel="noreferrer">
        <img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_square_2-d537fb228cf3ded904ef09b136fe3fec72548ebc1fea3fbbd1ad9e36364db38b.svg" alt="TMDB" />
      </a>
      <p>This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
    </footer>
  </div>;
}

function Dashboard({ user, onNotice }: { user: User; onNotice: (notice: Notice) => void }) {
  const navigate = useNavigate();
  const [groups, setGroups] = useState<Group[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [groupName, setGroupName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!db) return;
    const groupQuery = query(collection(db, "groups"), where("memberIds", "array-contains", user.uid));
    const inviteQuery = query(collectionGroup(db, "invites"), where("targetEmail", "==", user.email || ""));
    const stopGroups = onSnapshot(groupQuery, (snapshot) => {
      setGroups(snapshot.docs.map((entry) => asGroup(entry.id, entry.data())));
      setLoading(false);
    }, () => { setLoading(false); onNotice({ kind: "error", message: "Could not load your groups." }); });
    const stopInvites = onSnapshot(inviteQuery, (snapshot) => setInvites(snapshot.docs.map((entry) => asInvite(entry.id, entry.data()))));
    return () => { stopGroups(); stopInvites(); };
  }, [user.uid, user.email, onNotice]);

  useEffect(() => {
    if (!db) return;
    const firestore = db;
    const profile = profileFor(user);
    const staleGroups = groups.filter((group) => {
      const stored = group.memberProfiles[user.uid];
      return stored?.displayName !== profile.displayName || stored?.photoUrl !== profile.photoUrl;
    });
    if (!staleGroups.length) return;
    void Promise.all(staleGroups.map((group) => updateDoc(
      doc(firestore, "groups", group.id),
      { [`memberProfiles.${user.uid}`]: profile },
    ))).catch(() => onNotice({ kind: "error", message: "Could not refresh your member profile." }));
  }, [groups, user, onNotice]);

  const createGroup = async (event: FormEvent) => {
    event.preventDefault();
    const name = groupName.trim();
    if (!name || !db) return;
    setCreating(true);
    try {
      const profile = profileFor(user);
      const groupRef = await addDoc(collection(db, "groups"), {
        name,
        memberIds: [user.uid],
        ownerId: user.uid,
        memberProfiles: { [user.uid]: profile },
      });
      setGroupName("");
      navigate(`/groups/${groupRef.id}`);
    } catch (error) {
      onNotice({ kind: "error", message: error instanceof Error ? error.message : "Could not create the group." });
    } finally { setCreating(false); }
  };

  const acceptInvite = async (invite: Invite) => {
    if (!db) return;
    const firestore = db;
    try {
      const matching = await getDocs(query(collection(firestore, "groups", invite.groupId, "invites"), where("targetEmail", "==", invite.targetEmail)));
      await runTransaction(firestore, async (transaction) => {
        const groupRef = doc(firestore, "groups", invite.groupId);
        const groupSnapshot = await transaction.get(groupRef);
        if (!groupSnapshot.exists()) throw new Error("That group no longer exists.");
        const group = asGroup(groupSnapshot.id, groupSnapshot.data());
        if (!group.memberIds.includes(user.uid)) {
          transaction.update(groupRef, {
            memberIds: [...group.memberIds, user.uid],
            [`memberProfiles.${user.uid}`]: profileFor(user),
          });
        }
        matching.docs.forEach((entry) => transaction.delete(entry.ref));
      });
      navigate(`/groups/${invite.groupId}`);
    } catch (error) { onNotice({ kind: "error", message: error instanceof Error ? error.message : "Could not accept this invite." }); }
  };

  const declineInvite = async (invite: Invite) => {
    if (!db) return;
    try {
      const matching = await getDocs(query(collection(db, "groups", invite.groupId, "invites"), where("targetEmail", "==", invite.targetEmail)));
      const batch = writeBatch(db);
      matching.docs.forEach((entry) => batch.delete(entry.ref));
      await batch.commit();
      onNotice({ kind: "success", message: `Declined ${invite.groupName}.` });
    } catch { onNotice({ kind: "error", message: "Could not decline this invite." }); }
  };

  const visibleInvites = invites.filter((invite) => !groups.some((group) => group.id === invite.groupId));
  const groupsPanel = <section className="groups-panel">
    <div className="section-title"><h2>My Groups</h2></div>
    {groups.length ? <div className="group-grid">{groups.map((group) => <button key={group.id} className="group-card" onClick={() => navigate(`/groups/${group.id}`)}>
      <span className="group-card-icon" aria-hidden="true" /><span><strong>{group.name}</strong><small>{group.memberIds.length} {group.memberIds.length === 1 ? "member" : "members"}</small></span><i aria-hidden="true">›</i>
    </button>)}</div> : <Empty title="No Groups Yet" body="Create a group to start curating watchlists and voting on movies with your friends!" action={<button className="primary-link" onClick={() => document.getElementById("new-group")?.focus()}>Create Your First Group</button>} />}
  </section>;
  const invitesPanel = <aside className="invites-panel">
    <div className="section-title"><h2>Pending Invites</h2></div>
    {visibleInvites.length ? visibleInvites.map((invite) => <article className="invite-card" key={invite.id}><h3>You’ve been invited!</h3><p>To join group: {invite.groupName}</p><div><button className="secondary-button" onClick={() => declineInvite(invite)}>Decline</button><button onClick={() => acceptInvite(invite)}>Accept</button></div></article>) : <p className="panel-empty">New invitations will appear here.</p>}
  </aside>;
  return <>
    <section className="page-heading dashboard-heading">
      <div><h1>My Groups</h1></div>
      <form className="quick-create" onSubmit={createGroup}>
        <label htmlFor="new-group">New Group</label>
        <div><input id="new-group" value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="Group name" maxLength={100} /><button disabled={creating}>{creating ? "Creating…" : "Create"}</button></div>
      </form>
    </section>
    {/* Invites lead when any exist: the phone layout stacks these panels, and a new
        invitee's first screen was the "No Groups Yet" zero state with the accept
        card below the fold. Desktop placement is pinned per-panel in CSS, so DOM
        order here only drives the stacked layout and reading/tab order — where the
        invite is the primary action. */}
    {loading ? <Loading /> : <div className="dashboard-grid">
      {visibleInvites.length ? <>{invitesPanel}{groupsPanel}</> : <>{groupsPanel}{invitesPanel}</>}
    </div>}
  </>;
}

function GroupPage({ user, onNotice }: { user: User; onNotice: (notice: Notice) => void }) {
  const { groupId = "" } = useParams();
  const navigate = useNavigate();
  const [group, setGroup] = useState<Group | null>(null);
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [hiddenIds, setHiddenIds] = useState<number[]>([]);
  const [pendingInvites, setPendingInvites] = useState<Invite[]>([]);
  const [sort, setSort] = useState<"date" | "score">("date");
  const [rename, setRename] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [showOptions, setShowOptions] = useState(false);

  useEffect(() => {
    if (!db || !groupId) return;
    const stopGroup = onSnapshot(doc(db, "groups", groupId), (snapshot) => setGroup(snapshot.exists() ? asGroup(snapshot.id, snapshot.data()) : null));
    const stopRecs = onSnapshot(collection(db, "groups", groupId, "recommendations"), (snapshot) => setRecommendations(snapshot.docs.map((entry) => asRecommendation(entry.data()))));
    const stopHidden = onSnapshot(collection(db, "users", user.uid, "hiddenItems"), (snapshot) => setHiddenIds(snapshot.docs.map((entry) => Number(entry.id)).filter(Number.isFinite)));
    const stopInvites = onSnapshot(collection(db, "groups", groupId, "invites"), (snapshot) => setPendingInvites(snapshot.docs.map((entry) => asInvite(entry.id, entry.data()))), () => setPendingInvites([]));
    return () => { stopGroup(); stopRecs(); stopHidden(); stopInvites(); };
  }, [groupId, user.uid]);

  useEffect(() => { setRename(group?.name || ""); }, [group?.name]);

  useEffect(() => {
    if (!showOptions) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setShowOptions(false); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [showOptions]);

  const visibleRecommendations = useMemo(() => recommendations.filter((recommendation) => !hiddenIds.includes(recommendation.tmdbId)).sort((a, b) => sort === "score" ? b.netScore - a.netScore || b.addedAtTimestamp - a.addedAtTimestamp : b.addedAtTimestamp - a.addedAtTimestamp), [recommendations, hiddenIds, sort]);

  const castVote = async (recommendation: Recommendation, upvote: boolean) => {
    if (!db || recommendation.addedBy === user.uid) return;
    const firestore = db;
    try {
      await runTransaction(firestore, async (transaction) => {
        const reference = doc(firestore, "groups", groupId, "recommendations", String(recommendation.tmdbId));
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) return;
        const current = asRecommendation(snapshot.data());
        const upvoters = new Set(current.upvoters);
        const downvoters = new Set(current.downvoters);
        if (upvote) {
          if (upvoters.has(user.uid)) upvoters.delete(user.uid);
          else { upvoters.add(user.uid); downvoters.delete(user.uid); }
        } else if (downvoters.has(user.uid)) {
          downvoters.delete(user.uid);
        } else {
          downvoters.add(user.uid); upvoters.delete(user.uid);
        }
        transaction.update(reference, { upvoters: [...upvoters], downvoters: [...downvoters], netScore: upvoters.size - downvoters.size });
      });
    } catch { onNotice({ kind: "error", message: "Your vote could not be saved." }); }
  };

  const hideItem = async (recommendation: Recommendation) => {
    if (!db) return;
    try {
      await setDoc(doc(db, "users", user.uid, "hiddenItems", String(recommendation.tmdbId)), {
        tmdbId: recommendation.tmdbId, title: recommendation.title, posterPath: recommendation.posterPath, mediaType: recommendation.mediaType, overview: recommendation.overview, hiddenAtTimestamp: Date.now(),
      });
      onNotice({ kind: "success", message: `${recommendation.title} is hidden from your lists.` });
    } catch { onNotice({ kind: "error", message: "Could not hide this title." }); }
  };

  const deleteRecommendation = async (recommendation: Recommendation) => {
    if (!db || recommendation.addedBy !== user.uid || !window.confirm(`Remove ${recommendation.title} from this group?`)) return;
    try { await deleteDoc(doc(db, "groups", groupId, "recommendations", String(recommendation.tmdbId))); }
    catch { onNotice({ kind: "error", message: "Could not remove this recommendation." }); }
  };

  const renameGroup = async (event: FormEvent) => {
    event.preventDefault();
    const name = rename.trim();
    if (!db || !name || name === group?.name) return;
    try {
      const invites = await getDocs(collection(db, "groups", groupId, "invites"));
      const batch = writeBatch(db);
      batch.update(doc(db, "groups", groupId), { name });
      invites.docs.forEach((entry) => batch.update(entry.ref, { groupName: name }));
      await batch.commit();
      onNotice({ kind: "success", message: "Group renamed." });
    } catch { onNotice({ kind: "error", message: "Could not rename this group." }); }
  };

  const sendInvite = async (event: FormEvent) => {
    event.preventDefault();
    // Normalized before it is used for anything (#52). targetEmail is compared for
    // exact equality by the recipient's dashboard query above and by the delete rule
    // (`targetEmail == request.auth.token.email`), both of which see Google's
    // trimmed, lowercase token email — so a stray space or one capital letter stored
    // an invite its recipient could neither see nor dismiss, while the Cloud Function
    // still emailed them about it. This const feeds the dedupe query, the written
    // doc, and the confirmation copy, so normalizing it here covers all three.
    // Existing documents are NOT repaired by this; see ISSUE_52_EMAIL_CASING_HANDOFF.md.
    const targetEmail = inviteEmail.trim().toLowerCase();
    if (!db || !targetEmail || !group) return;
    setBusy(true);
    try {
      const existing = await getDocs(query(collection(db, "groups", groupId, "invites"), where("targetEmail", "==", targetEmail)));
      // groupId stays on the doc even though the path now carries it: the
      // dashboard and accept flow read it, and the rules enforce field == path.
      if (existing.empty) await addDoc(collection(db, "groups", groupId, "invites"), { targetEmail, groupId, groupName: group.name, inviterId: user.uid });
      setInviteEmail("");
      onNotice({ kind: "success", message: existing.empty ? `Invitation sent to ${targetEmail}.` : "That invitation is already pending." });
    } catch { onNotice({ kind: "error", message: "Could not send the invitation." }); }
    finally { setBusy(false); }
  };

  const revokeInvite = async (invite: Invite) => {
    if (!db) return;
    try { await deleteDoc(doc(db, "groups", invite.groupId, "invites", invite.id)); onNotice({ kind: "success", message: `Revoked the invitation to ${invite.targetEmail}.` }); }
    catch { onNotice({ kind: "error", message: "Could not revoke that invitation." }); }
  };

  const leaveGroup = async () => {
    if (!db || !group || !window.confirm(`Leave ${group.name}?`)) return;
    const firestore = db;
    try {
      const invites = await getDocs(collection(firestore, "groups", groupId, "invites"));
      await runTransaction(firestore, async (transaction) => {
        const reference = doc(firestore, "groups", groupId);
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists()) return;
        const current = asGroup(snapshot.id, snapshot.data());
        const remaining = current.memberIds.filter((id) => id !== user.uid);
        if (current.ownerId === user.uid && remaining.length === 0) {
          invites.docs.forEach((entry) => transaction.delete(entry.ref));
          transaction.delete(reference);
        } else {
          const change: Record<string, unknown> = { memberIds: remaining, [`memberProfiles.${user.uid}`]: deleteField() };
          if (current.ownerId === user.uid) change.ownerId = remaining[0];
          transaction.update(reference, change);
        }
      });
      navigate("/groups");
    } catch { onNotice({ kind: "error", message: "Could not leave this group." }); }
  };

  const deleteGroup = async () => {
    if (!db || !group || group.ownerId !== user.uid || !window.confirm(`Delete ${group.name}? This cannot be undone.`)) return;
    try {
      const invites = await getDocs(collection(db, "groups", groupId, "invites"));
      const batch = writeBatch(db);
      invites.docs.forEach((entry) => batch.delete(entry.ref));
      batch.delete(doc(db, "groups", groupId));
      await batch.commit();
      navigate("/groups");
    } catch { onNotice({ kind: "error", message: "Could not delete this group." }); }
  };

  if (group === null) return <section className="not-found"><p className="eyebrow">Screening room unavailable</p><h1>We can’t find this group.</h1><Link to="/groups">Back to your groups</Link></section>;
  const isOwner = group.ownerId === user.uid;
  // Rendered in two hosts: the sidebar <details> on the two-panel layout, and a
  // modal sheet behind the hero's Options button on the single-column phone layout,
  // where the sidebar used to stack below the recommendation list and was never
  // seen past a few titles. The native clients keep these behind an options menu
  // for the same reason. Both hosts stay mounted (CSS shows one at a time), so the
  // suffix keeps label/input ids unique.
  const optionsContent = (idSuffix: string) => <div className="settings-content"><form onSubmit={renameGroup}><label htmlFor={`rename-group-${idSuffix}`}>Group Name</label><div className="inline-form"><input id={`rename-group-${idSuffix}`} value={rename} onChange={(event) => setRename(event.target.value)} maxLength={100} /><button>Rename</button></div></form><form onSubmit={sendInvite}><label htmlFor={`invite-email-${idSuffix}`}>Invite Friend</label><div className="inline-form"><input id={`invite-email-${idSuffix}`} type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="Email address" /><button disabled={busy}>{busy ? "…" : "Invite"}</button></div></form>{pendingInvites.length > 0 && <div className="pending-list"><p>Pending Invites ({pendingInvites.length})</p>{pendingInvites.map((invite) => <div key={invite.id}><span>{invite.targetEmail}</span><button onClick={() => revokeInvite(invite)}>Revoke</button></div>)}</div>}<div className="danger-zone"><button className="text-button" onClick={leaveGroup}>Leave Group</button>{isOwner && <button className="danger-button" onClick={deleteGroup}>Delete Group</button>}</div></div>;
  return <>
    <section className="group-hero">
      <div><Link className="back-link" to="/groups">← Back</Link><div className="group-title-row"><h1>{group.name}</h1><button type="button" className="group-options-button" onClick={() => setShowOptions(true)} aria-haspopup="dialog" aria-expanded={showOptions}><span aria-hidden="true">⚙</span> Options</button></div><div className="member-strip">{group.memberIds.map((id) => { const member = group.memberProfiles[id]; return <span key={id} title={member?.displayName || "Group member"}>{member?.photoUrl ? <img src={member.photoUrl} alt="" referrerPolicy="no-referrer" /> : (member?.displayName || "?").slice(0, 1)}</span>; })}</div></div>
      <Link className="primary-link" to={`/groups/${groupId}/search`}><span aria-hidden="true">+</span> Add Recommendation</Link>
    </section>
    <div className="group-layout">
      <section className="watchlist-panel"><div className="list-toolbar"><div><h2>Recommendations</h2></div><label className="select-label">Sort<select value={sort} onChange={(event) => setSort(event.target.value as "date" | "score")}><option value="date">Latest</option><option value="score">Top Rated</option></select></label></div>
        {visibleRecommendations.length ? <div className="recommendation-list">{visibleRecommendations.map((recommendation) => <article className="recommendation" key={recommendation.tmdbId}>
          {/* Group-aware (#62). Without ?groupId the details page has no group, so its
              More like this rail dead-ends: you browse from a title you own to
              something you want and there is no way to add it. The native clients
              carry the group on this path for the same reason. */}
          <Link className="poster-link" to={`/title/${recommendation.mediaType}/${recommendation.tmdbId}?groupId=${groupId}`}><Poster path={recommendation.posterPath} title={recommendation.title} /></Link>
          <div className="recommendation-copy"><div className="title-line"><Link to={`/title/${recommendation.mediaType}/${recommendation.tmdbId}?groupId=${groupId}`}>{recommendation.title}</Link></div><span className="type-pill">{recommendation.mediaType === "tv" ? "TV" : "Movie"}</span><p>{recommendation.overview || "No overview available."}</p><small>{recommendation.addedBy === user.uid ? "You" : group.memberProfiles[recommendation.addedBy]?.displayName || "Member"} · {formatDate(recommendation.addedAtTimestamp)}</small></div>
          <div className="vote-box"><button aria-label={`Upvote ${recommendation.title}`} className={recommendation.upvoters.includes(user.uid) ? "active-up" : ""} disabled={recommendation.addedBy === user.uid} onClick={() => castVote(recommendation, true)}>▲</button><strong>{recommendation.netScore > 0 ? "+" : ""}{recommendation.netScore}</strong><button aria-label={`Downvote ${recommendation.title}`} className={recommendation.downvoters.includes(user.uid) ? "active-down" : ""} disabled={recommendation.addedBy === user.uid} onClick={() => castVote(recommendation, false)}>▼</button></div>
          <div className="recommendation-actions" aria-label={`Actions for ${recommendation.title}`}><button className="hide-action" aria-label={`Hide ${recommendation.title}`} title="Hide this title from your watchlists" onClick={() => hideItem(recommendation)}>Hide</button>{recommendation.addedBy === user.uid && <button className="remove-action" aria-label={`Remove ${recommendation.title}`} title="Remove this recommendation from the group" onClick={() => deleteRecommendation(recommendation)}>Remove</button>}</div>
        </article>)}</div> : <Empty title="No recommendations yet" body="Add movies or TV shows your group should watch together." action={<Link className="primary-link" to={`/groups/${groupId}/search`}>Add Recommendation</Link>} />}
      </section>
      <aside className="group-sidebar"><details open><summary>Group Options <span>⌄</span></summary>{optionsContent("panel")}</details>
      </aside>
    </div>
    {showOptions ? <div className="options-sheet-backdrop" role="presentation" onClick={() => setShowOptions(false)}>
      <section className="options-sheet" role="dialog" aria-modal="true" aria-labelledby="group-options-title" onClick={(event) => event.stopPropagation()}>
        <div className="options-sheet-title"><h2 id="group-options-title">Group Options</h2><button type="button" aria-label="Close group options" onClick={() => setShowOptions(false)}>×</button></div>
        {optionsContent("sheet")}
      </section>
    </div> : null}
  </>;
}

function SearchPage({ user, onNotice }: { user: User; onNotice: (notice: Notice) => void }) {
  const { groupId = "" } = useParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<TmdbSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const term = search.trim();
    if (!term) { setResults([]); setError(""); return; }
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try { setResults(await searchTitles(term)); }
      catch (issue) { setError(issue instanceof Error ? issue.message : "Search failed."); }
      finally { setLoading(false); }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Trending fills the idle screen (#59). Fetched once — the list is stable for a
  // week — and treated as decoration: a failure leaves it empty and the idle prompt
  // stands, rather than reporting an error for a request the user never made.
  const [trending, setTrending] = useState<TmdbSearchResult[]>([]);
  useEffect(() => {
    let cancelled = false;
    void trendingTitles()
      .then((results) => { if (!cancelled) setTrending(results); })
      .catch(() => { if (!cancelled) setTrending([]); });
    return () => { cancelled = true; };
  }, []);

  const addTitle = async (result: TmdbSearchResult) => {
    if (!db || (result.media_type !== "movie" && result.media_type !== "tv")) return;
    const firestore = db;
    try {
      const recommendation: Recommendation = { tmdbId: result.id, mediaType: result.media_type, title: titleOf(result), overview: result.overview || "", posterPath: result.poster_path || "", addedBy: user.uid, netScore: 1, upvoters: [user.uid], downvoters: [], addedAtTimestamp: Date.now() };
      await runTransaction(firestore, async (transaction) => {
        const reference = doc(firestore, "groups", groupId, "recommendations", String(result.id));
        const existing = await transaction.get(reference);
        if (!existing.exists()) transaction.set(reference, recommendation);
      });
      onNotice({ kind: "success", message: `${recommendation.title} is on the list.` });
      navigate(`/groups/${groupId}`);
    } catch { onNotice({ kind: "error", message: "Could not add that title." }); }
  };

  return <section className="search-page"><Link className="back-link" to={`/groups/${groupId}`}>← Back</Link><div className="search-heading"><h1>Search TMDB</h1><p>Search for a movie or TV show to add.</p></div><label className="search-field"><span aria-hidden="true">⌕</span><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search for movies or TV shows…" /><button onClick={() => setSearch("")} hidden={!search}>Clear</button></label>
    {loading && <Loading label="Searching TMDB…" />}{error && <p className="inline-error">{error}</p>}{!loading && search && !error && results.length === 0 && <Empty title={`No results for "${search}"`} body="Check the spelling, or try a shorter or different title." />}
    {!search && !loading && trending.length > 0 && <section className="trending"><h2>Trending this week</h2><div className="trending-grid">{trending.map((result) => <Link className="trending-card" key={`${result.media_type}-${result.id}`} to={`/title/${result.media_type}/${result.id}?groupId=${groupId}`}>{tmdbImage(result.poster_path, "medium") ? <img src={tmdbImage(result.poster_path, "medium")} alt="" /> : <span className="trending-fallback" aria-hidden="true">FWF</span>}<strong>{titleOf(result)}</strong><span>{result.media_type === "tv" ? "TV" : "Movie"}</span></Link>)}</div></section>}
    <div className="search-results">{results.map((result) => <article className="search-result" key={`${result.media_type}-${result.id}`}><Poster path={result.poster_path} title={titleOf(result)} /><div><div className="title-line"><Link to={`/title/${result.media_type}/${result.id}?groupId=${groupId}`}>{titleOf(result)}</Link></div><span className="type-pill">{result.media_type === "tv" ? "TV" : "Movie"}</span><p>{result.overview || "No overview available."}</p><small>{result.release_date || result.first_air_date || "Release date unknown"}</small></div><button onClick={() => addTitle(result)}>Add</button></article>)}</div>
  </section>;
}

function TitleDetails({ user, onNotice }: { user: User; onNotice: (notice: Notice) => void }) {
  const { tmdbId = "", mediaType = "" } = useParams();
  const navigate = useNavigate();
  const [details, setDetails] = useState<TmdbDetails | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const id = Number(tmdbId);

  // Present when this title was opened as an add-candidate from search or trending;
  // absent when opened from the group list, where it is already on the list and
  // there is nothing to add it to (#59). Mirrors the optional nav argument the
  // Android and iOS clients carry for the same purpose.
  const [searchParams] = useSearchParams();
  const candidateGroupId = searchParams.get("groupId");

  // Following a "More like this" link navigates within the same route, so React
  // Router keeps the browser's scroll offset — and the rail lives at the BOTTOM of
  // the page, so you would land halfway down the new title with its poster,
  // overview and providers above you. Tapping a similar title means you want to
  // read about it, so start at the top. Keyed on the title, not the route, so it
  // fires when only the params change. `body` scrolls here (no inner scroll
  // container), which is why this is window.scrollTo.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id, mediaType]);
  const [adding, setAdding] = useState(false);
  const [alreadyInGroup, setAlreadyInGroup] = useState(false);

  // Live rather than one-shot: someone else in the group can add this title while
  // you are reading about it, and the button should stop offering a duplicate.
  useEffect(() => {
    if (!db || !candidateGroupId || !Number.isInteger(id)) return;
    return onSnapshot(
      doc(db, "groups", candidateGroupId, "recommendations", String(id)),
      (snapshot) => setAlreadyInGroup(snapshot.exists()),
      () => setAlreadyInGroup(false),
    );
  }, [candidateGroupId, id]);

  const addToGroup = async () => {
    if (!db || !candidateGroupId || !details) return;
    if (mediaType !== "movie" && mediaType !== "tv") return;
    const firestore = db;
    setAdding(true);
    try {
      const recommendation: Recommendation = { tmdbId: details.id, mediaType, title: titleOf(details), overview: details.overview || "", posterPath: details.poster_path || "", addedBy: user.uid, netScore: 1, upvoters: [user.uid], downvoters: [], addedAtTimestamp: Date.now() };
      await runTransaction(firestore, async (transaction) => {
        const reference = doc(firestore, "groups", candidateGroupId, "recommendations", String(details.id));
        const existing = await transaction.get(reference);
        if (!existing.exists()) transaction.set(reference, recommendation);
      });
      onNotice({ kind: "success", message: `${recommendation.title} is on the list.` });
      navigate(`/groups/${candidateGroupId}`);
    } catch {
      onNotice({ kind: "error", message: "Could not add that title." });
    } finally {
      setAdding(false);
    }
  };
  useEffect(() => {
    if (!Number.isInteger(id)) return;
    let cancelled = false;
    void getTitleDetails(id, mediaType)
      .then((result) => { if (!cancelled) setDetails(result); })
      .catch((issue: unknown) => { if (!cancelled) setError(issue instanceof Error ? issue.message : "Could not load this title."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, mediaType]);
  if (!Number.isInteger(id)) return <section className="not-found"><h1>Title unavailable</h1><p>This title is not available.</p></section>;
  if (loading) return <Loading label="Loading title details…" />;
  if (!details) return <section className="not-found"><h1>Title unavailable</h1><p>{error}</p></section>;
  const title = titleOf(details);
  const similar = similarTitles(details, mediaType);
  return <section className="details-page"><button type="button" className="back-link back-button" onClick={() => navigate(-1)}>← Back</button><div className="details-hero"><Poster path={details.poster_path} title={title} size="medium" /><div><h1>{title}</h1><p className="rating">★ {details.vote_average.toFixed(1)} <small>/ 10</small></p></div></div><section className="overview-section"><h2>Overview</h2><p>{details.overview || "No overview available."}</p></section>{candidateGroupId && <div className="add-to-group"><button className="primary-button" onClick={addToGroup} disabled={adding || alreadyInGroup}>{adding ? "Adding…" : alreadyInGroup ? "Already in this group" : "Add to this group"}</button></div>}<WatchProvidersSection watchProviders={details["watch/providers"]} />{details.credits?.cast?.length ? <section className="cast-section"><h2>Top Cast</h2><div className="cast-grid">{details.credits.cast.slice(0, 10).map((person) => <article key={`${person.name}-${person.character || ""}`}><div className="cast-photo">{tmdbImage(person.profile_path, "profile") ? <img src={tmdbImage(person.profile_path, "profile")} alt="" /> : person.name.slice(0, 1)}</div><strong>{person.name}</strong><span>{person.character || ""}</span></article>)}</div></section> : null}
    {/* More like this (#62). Turns the details page from a dead end into a browsing
        surface — before this the only way into the catalogue was typing an exact title.
        The candidate group rides along in the link so a title found three hops deep can
        still be added. */}
    {similar.length > 0 && <section className="similar-section"><h2>More like this</h2><div className="similar-grid">{similar.slice(0, 12).map((item) => <Link className="similar-card" key={`${item.media_type}-${item.id}`} to={`/title/${item.media_type}/${item.id}${candidateGroupId ? `?groupId=${candidateGroupId}` : ""}`}>{tmdbImage(item.poster_path, "medium") ? <img src={tmdbImage(item.poster_path, "medium")} alt="" /> : <span className="similar-fallback" aria-hidden="true">FWF</span>}<strong>{titleOf(item)}</strong></Link>)}</div></section>}
  </section>;
}

function WatchProvidersSection({ watchProviders }: { watchProviders: TmdbDetails["watch/providers"] }) {
  const [region, setRegion] = useState(preferredWatchRegion);
  const [showRegionPicker, setShowRegionPicker] = useState(false);
  const hasProviderData = Object.keys(watchProviders?.results ?? {}).length > 0;
  const regional = useMemo(() => providersForRegion(watchProviders, region), [watchProviders, region]);
  const options = useMemo(() => regionOptions(watchProviders, region), [watchProviders, region]);

  if (!hasProviderData) return null;
  const selectRegion = (nextRegion: string) => {
    setRegion(persistWatchRegion(nextRegion));
    setShowRegionPicker(false);
  };

  return <section className="watch-providers-section" aria-labelledby="watch-providers-heading">
    <div className="watch-providers-heading">
      <h2 id="watch-providers-heading">Where to Watch</h2>
      <button type="button" className="region-button" onClick={() => setShowRegionPicker(true)} aria-haspopup="dialog" aria-expanded={showRegionPicker}>
        {regionDisplayName(regional.region)} <span aria-hidden="true">▾</span>
      </button>
    </div>
    {regional.providers.length ? <div className="provider-list">{regional.providers.map((provider) => <ProviderRow key={provider.providerId} provider={provider} />)}</div> : <p className="provider-empty">Not available on any service in {regionDisplayName(regional.region)}.</p>}
    <p className="justwatch-attribution">Streaming data provided by JustWatch{regional.justWatchLink ? <><span aria-hidden="true"> · </span><a href={regional.justWatchLink} target="_blank" rel="noreferrer">View</a></> : null}</p>
    {showRegionPicker ? <RegionPicker options={options} selected={regional.region} onSelect={selectRegion} onDismiss={() => setShowRegionPicker(false)} /> : null}
  </section>;
}

function ProviderRow({ provider }: { provider: ProviderAvailability }) {
  const logo = tmdbImage(provider.logoPath, "provider");
  return <article className="provider-row">
    <div className="provider-logo" aria-hidden="true">{logo ? <img src={logo} alt="" /> : provider.name.slice(0, 1).toUpperCase()}</div>
    <div><h3>{provider.name}</h3><div className="offer-pills">{provider.offers.map((offer) => <OfferPill key={offer} offer={offer} />)}</div></div>
  </article>;
}

function OfferPill({ offer }: { offer: WatchOffer }) {
  const className = offer === "Subscription" ? "subscription" : offer === "Free" || offer === "Free with ads" ? "free" : offer === "Rent" ? "rent" : "buy";
  return <span className={`offer-pill ${className}`}>{offer}</span>;
}

function RegionPicker({ options, selected, onSelect, onDismiss }: { options: string[]; selected: string; onSelect: (region: string) => void; onDismiss: () => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onDismiss(); };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onDismiss]);
  return <div className="region-picker-backdrop" role="presentation" onClick={onDismiss}>
    <section className="region-picker" role="dialog" aria-modal="true" aria-labelledby="region-picker-title" onClick={(event) => event.stopPropagation()}>
      <div className="region-picker-title"><h2 id="region-picker-title">Region</h2><button type="button" aria-label="Close region picker" onClick={onDismiss}>×</button></div>
      <div className="region-options" role="listbox" aria-label="Available regions">{options.map((region) => <button key={region} type="button" role="option" aria-selected={region === selected} onClick={() => onSelect(region)}>{regionDisplayName(region)}{region === selected ? <span aria-label="Selected">✓</span> : null}</button>)}</div>
    </section>
  </div>;
}

function HiddenItems({ user, onNotice }: { user: User; onNotice: (notice: Notice) => void }) {
  const [items, setItems] = useState<HiddenItem[]>([]);
  useEffect(() => {
    if (!db) return;
    return onSnapshot(collection(db, "users", user.uid, "hiddenItems"), (snapshot) => setItems(snapshot.docs.map((entry) => asHiddenItem(entry.data())).sort((a, b) => b.hiddenAtTimestamp - a.hiddenAtTimestamp)), () => onNotice({ kind: "error", message: "Could not load hidden titles." }));
  }, [user.uid, onNotice]);
  const unhide = async (item: HiddenItem) => {
    if (!db) return;
    try { await deleteDoc(doc(db, "users", user.uid, "hiddenItems", String(item.tmdbId))); onNotice({ kind: "success", message: `${item.title} is back in your lists.` }); }
    catch { onNotice({ kind: "error", message: "Could not unhide this title." }); }
  };
  return <section className="hidden-page"><div className="page-heading"><h1>Hidden Items</h1></div>{items.length ? <div className="hidden-grid">{items.map((item) => <article className="hidden-card" key={item.tmdbId}><Poster path={item.posterPath} title={item.title} /><div><h2>{item.title}</h2><span className="type-pill">{item.mediaType === "tv" ? "TV" : "Movie"}</span><p>{item.overview || ""}</p><button aria-label={`Unhide ${item.title}`} onClick={() => unhide(item)}>◉</button></div></article>)}</div> : <Empty title="No hidden items" body="Items you’ve hidden from your group watchlists will appear here. You can always unhide them later." />}</section>;
}

function InvitePage({ user }: { user: User }) {
  return <section className="invite-page"><div className="invite-spotlight">✦</div><p className="eyebrow">You’re invited</p><h1>Your next watchlist is waiting.</h1><p>Sign in with the email address that received the invitation. Once you do, you can accept it from your groups.</p><Link className="primary-link" to="/groups">Open my groups</Link><small>Signed in as {user.email || profileFor(user).displayName}</small></section>;
}

function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><AppIcon /></div><h2>{title}</h2><p>{body}</p>{action}</div>;
}

function RouterApp() {
  const [user, setUser] = useState<User | null>(auth?.currentUser || null);
  const [ready, setReady] = useState(!firebaseConfigured);
  const [notice, setNotice] = useState<Notice>(null);
  useEffect(() => {
    if (!auth || !db) return;
    return onAuthStateChanged(auth, (nextUser) => { setUser(nextUser); setReady(true); });
  }, []);
  useEffect(() => {
    if (!user || !db) return;
    const profile = profileFor(user);
    void setDoc(doc(db, "users", user.uid), { id: user.uid, email: user.email || "", ...profile }, { merge: true });
  }, [user]);
  if (!firebaseConfigured) return <ConnectionRequired />;
  if (!ready) return <Loading label="Opening Films with Friends…" />;
  if (!user) return <Login />;
  return <AppShell user={user} onNotice={setNotice}><NoticeBanner notice={notice} onDismiss={() => setNotice(null)} /><Routes>
    <Route path="/login" element={<Navigate to="/groups" replace />} />
    <Route path="/groups" element={<Dashboard user={user} onNotice={setNotice} />} />
    <Route path="/groups/:groupId" element={<GroupPage user={user} onNotice={setNotice} />} />
    <Route path="/groups/:groupId/search" element={<SearchPage user={user} onNotice={setNotice} />} />
    <Route path="/title/:mediaType/:tmdbId" element={<TitleDetails user={user} onNotice={setNotice} />} />
    <Route path="/hidden-items" element={<HiddenItems user={user} onNotice={setNotice} />} />
    <Route path="/invite" element={<InvitePage user={user} />} />
    <Route path="*" element={<Navigate to="/groups" replace />} />
  </Routes></AppShell>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><RouterApp /></BrowserRouter></StrictMode>);
