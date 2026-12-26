// Shell routes. The layout (Sidebar + main) is the root route; the index
// route renders the empty state; `$` is a splat that catches all sub-paths and
// hands the URI to EntityRoute for entity resolution.
//
// URLs are canonical: `/wp-admin/admin.php?page=cortext&p=/<app-path>`. The
// router emits those hrefs on navigation and parses them back on load.

import { useEffect, useRef } from '@wordpress/element';
import { privateApis as routePrivateApis } from '@wordpress/route';
import { SlotFillProvider } from '@wordpress/components';

import AppearanceProvider, {
	SidebarThemeProvider,
} from './components/AppearanceProvider';
import AppearancePreview from './components/appearance/AppearancePreview';
import Sidebar from './components/Sidebar';
import EntityRoute from './router/EntityRoute';
import CommandPalette from './components/CommandPalette';
import { DocumentPeekProvider } from './components/DocumentPeekProvider';
import DocumentPeekHost from './components/DocumentPeekHost';
import { DocumentPeekLayer } from './components/DocumentPeekLayer';
import { SurfaceFocusProvider } from './components/SurfaceFocusContext';
import { ActiveEditorProvider } from './components/ActiveEditorContext';
import useSidebarLayout from './hooks/useSidebarLayout';
import isEditableTarget from './hooks/isEditableTarget';
import { FavoritesProvider } from './hooks/useFavorites';
import { NotificationsProvider } from './hooks/useNotifications';
import { RecentsProvider } from './hooks/useRecents';
import { WorkspaceHomeProvider } from './hooks/useWorkspaceHome';
import Tour from './tour/Tour';
import { TourProvider } from './tour/TourContext';
import { unlock } from './lock-unlock';
import { carryPinnedPeek, stringifySearch } from './router/peekSearch';

const {
	createRouter,
	createRootRoute,
	createRoute,
	createBrowserHistory,
	RouterProvider,
	parseHref,
} = unlock( routePrivateApis );

// Cmd/Ctrl+\ to toggle the sidebar. Cmd+B would clash with rich-text bold
// inside the editor iframe.
function RootLayout() {
	const { collapsed, width, toggleCollapsed, setWidth } = useSidebarLayout();
	const canvasRef = useRef( null );

	useEffect( () => {
		const onKeyDown = ( event ) => {
			if ( event.key !== '\\' || ! ( event.metaKey || event.ctrlKey ) ) {
				return;
			}
			if ( isEditableTarget( event.target ) ) {
				return;
			}
			event.preventDefault();
			toggleCollapsed();
		};
		window.addEventListener( 'keydown', onKeyDown );
		return () => window.removeEventListener( 'keydown', onKeyDown );
	}, [ toggleCollapsed ] );

	return (
		<AppearanceProvider>
			<SurfaceFocusProvider>
				<SlotFillProvider>
					<WorkspaceHomeProvider>
						<FavoritesProvider>
							<RecentsProvider>
								<NotificationsProvider>
									<ActiveEditorProvider>
										<DocumentPeekProvider>
											<DocumentPeekHost />
											<div className="cortext-shell">
												<SidebarThemeProvider>
													<Sidebar
														collapsed={ collapsed }
														width={ width }
														onToggleCollapsed={
															toggleCollapsed
														}
														onWidthChange={
															setWidth
														}
													/>
												</SidebarThemeProvider>
												<main
													ref={ canvasRef }
													className="cortext-shell__canvas"
													tabIndex={ -1 }
												>
													<SidebarThemeProvider>
														<AppearancePreview />
													</SidebarThemeProvider>
													<EntityRoute
														history={
															router.history
														}
													/>
												</main>
												<DocumentPeekLayer />
											</div>
											<TourProvider>
												<CommandPalette
													canvasRef={ canvasRef }
												/>
												<Tour />
											</TourProvider>
										</DocumentPeekProvider>
									</ActiveEditorProvider>
								</NotificationsProvider>
							</RecentsProvider>
						</FavoritesProvider>
					</WorkspaceHomeProvider>
				</SlotFillProvider>
			</SurfaceFocusProvider>
		</AppearanceProvider>
	);
}

const rootRoute = createRootRoute( {
	component: RootLayout,
	search: { middlewares: [ carryPinnedPeek ] },
} );

const indexRoute = createRoute( {
	getParentRoute: () => rootRoute,
	path: '/',
} );

const splatRoute = createRoute( {
	getParentRoute: () => rootRoute,
	path: '$',
} );

const routeTree = rootRoute.addChildren( [ indexRoute, splatRoute ] );

const ADMIN_PATH = new URL(
	window.cortextSettings?.adminUrl ?? '/wp-admin/',
	window.location.origin
).pathname;
const MENU_SLUG = window.cortextSettings?.menuSlug ?? 'cortext';

function parseLocation() {
	const params = new URLSearchParams( window.location.search );
	const appPath = params.get( 'p' ) || '/';
	params.delete( 'page' );
	params.delete( 'p' );
	const rest = params.toString();
	const appHref = appPath + ( rest ? '?' + rest : '' ) + window.location.hash;
	return parseHref( appHref, window.history.state );
}

function createHref( appHref ) {
	const url = new URL( appHref, 'http://_app_/' );
	// `URLSearchParams.toString()` encodes slashes in `p`, which is ugly
	// but round-trips correctly via `URLSearchParams.get` on the next read.
	// The page comes first, then what's open over it, like the peek.
	const params = new URLSearchParams( { page: MENU_SLUG, p: url.pathname } );
	new URLSearchParams( url.search ).forEach( ( value, key ) => {
		if ( key !== 'page' && key !== 'p' ) {
			params.append( key, value );
		}
	} );
	return `${ ADMIN_PATH }admin.php?${ params.toString() }${ url.hash }`;
}

export const router = createRouter( {
	routeTree,
	history: createBrowserHistory( { parseLocation, createHref } ),
	stringifySearch,
} );

export { RouterProvider };
