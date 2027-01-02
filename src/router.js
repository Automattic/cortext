// Shell routes. The layout (Sidebar + main) is the root route; the index
// route renders the empty state; `$` is a splat that catches all sub-paths and
// hands the URI to EntityRoute for entity resolution.
//
// URLs are canonical: `/wp-admin/admin.php?page=cortext&p=/<app-path>`. The
// router emits those hrefs on navigation and parses them back on load.

import { useEffect, useLayoutEffect, useRef } from '@wordpress/element';
import { privateApis as routePrivateApis } from '@wordpress/route';
import { SlotFillProvider } from '@wordpress/components';

import AppearanceProvider, {
	SidebarThemeProvider,
} from './components/AppearanceProvider';
import Appearance from './components/appearance/Appearance';
import ReadersPreview from './components/appearance/ReadersPreview';
import Sidebar from './components/Sidebar';
import EntityRoute from './router/EntityRoute';
import CommandPalette from './components/CommandPalette';
import { DocumentPeekProvider } from './components/DocumentPeekProvider';
import DocumentPeekHost from './components/DocumentPeekHost';
import { DocumentPeekLayer } from './components/DocumentPeekLayer';
import { SurfaceFocusProvider } from './components/SurfaceFocusContext';
import { ActiveEditorProvider } from './components/ActiveEditorContext';
import useSidebarDrawer from './hooks/useSidebarDrawer';
import useSidebarLayout from './hooks/useSidebarLayout';
import isEditableTarget from './hooks/isEditableTarget';
import { FavoritesProvider } from './hooks/useFavorites';
import { RecentsProvider } from './hooks/useRecents';
import { WorkspaceHomeProvider } from './hooks/useWorkspaceHome';
import Tour from './tour/Tour';
import { TourProvider } from './tour/TourContext';
import { useAppearanceState } from './theming/appearanceStore';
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
	const { collapsed, width, setCollapsed, toggleCollapsed, setWidth } =
		useSidebarLayout();
	const canvasRef = useRef( null );
	const drawer = useSidebarDrawer( canvasRef );
	const { isDrawer, toggle: toggleDrawer } = drawer;
	const toggleSidebar = isDrawer ? toggleDrawer : toggleCollapsed;
	const { isPreviewing } = useAppearanceState();

	// For touch styles shared with the canvas, which gets the same attribute.
	useLayoutEffect( () => {
		document.documentElement.toggleAttribute(
			'data-cortext-phone',
			isDrawer
		);
	}, [ isDrawer ] );

	useEffect( () => {
		if ( isPreviewing ) {
			return;
		}
		const onKeyDown = ( event ) => {
			if ( event.key !== '\\' || ! ( event.metaKey || event.ctrlKey ) ) {
				return;
			}
			if ( isEditableTarget( event.target ) ) {
				return;
			}
			event.preventDefault();
			// The drawer would open over a peek that covers the page.
			if (
				document.querySelector(
					'.cortext-row-detail-sidebar-shell--covers-page'
				)
			) {
				return;
			}
			toggleSidebar();
		};
		window.addEventListener( 'keydown', onKeyDown );
		return () => window.removeEventListener( 'keydown', onKeyDown );
	}, [ isPreviewing, toggleSidebar ] );

	return (
		<AppearanceProvider>
			<SurfaceFocusProvider>
				<SlotFillProvider>
					<WorkspaceHomeProvider>
						<FavoritesProvider>
							<RecentsProvider>
								<ActiveEditorProvider>
									<DocumentPeekProvider>
										<DocumentPeekHost />
										<div
											className={ `cortext-shell${
												isDrawer
													? ' has-sidebar-drawer'
													: ''
											}` }
										>
											<SidebarThemeProvider>
												<Sidebar
													// The preview shows it even to someone who keeps it folded.
													collapsed={
														! isDrawer &&
														collapsed &&
														! isPreviewing
													}
													drawer={ drawer }
													width={ width }
													onToggleCollapsed={
														toggleSidebar
													}
													onWidthChange={ setWidth }
												/>
											</SidebarThemeProvider>
											{ /* Pointer shortcut; Escape and the toggle close it too. */ }
											{ /* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */ }
											<div
												className={ `cortext-sidebar-scrim${
													drawer.isOpen
														? ' is-visible'
														: ''
												}` }
												onClick={ drawer.close }
											/>
											<main
												ref={ canvasRef }
												className="cortext-shell__canvas"
												tabIndex={ -1 }
												{ ...( drawer.isOpen
													? { inert: '' }
													: {} ) }
											>
												<ReadersPreview />
												<EntityRoute
													history={ router.history }
													onOpenSidebar={
														isDrawer
															? drawer.open
															: null
													}
												/>
											</main>
											<DocumentPeekLayer />
										</div>
										<Appearance canvasRef={ canvasRef } />
										<TourProvider>
											<CommandPalette
												canvasRef={ canvasRef }
												isSidebarCollapsed={ collapsed }
												setSidebarCollapsed={
													setCollapsed
												}
											/>
											<Tour />
										</TourProvider>
									</DocumentPeekProvider>
								</ActiveEditorProvider>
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
