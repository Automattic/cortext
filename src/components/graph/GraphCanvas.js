import { __ } from '@wordpress/i18n';
import { useEffect, useRef, useState } from '@wordpress/element';
import { useInstanceId, useReducedMotion } from '@wordpress/compose';
import { Button, VisuallyHidden } from '@wordpress/components';
import { fullscreen, lineSolid, plus } from '@wordpress/icons';
import {
	forceCollide,
	forceLink,
	forceManyBody,
	forceSimulation,
	forceX,
	forceY,
} from 'd3-force';

import { useKeptAnswer } from '../../hooks/useKeptAnswer';
import { COLLECTION_COLORS } from '../../documents/collectionColor';
import { relationName } from './graphFilters';
import { drawIcon, isIconDrawable, parseNodeIcon } from './graphIcons';
import { fitText, placeTitle } from './graphLabels';
import { closestToward, isInView } from './graphNavigation';

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 6;
// Titles fade in for every document between these two zoom levels, and show
// always on a small graph. A narrow map, like the inspector's, only titles
// the documents in focus.
const LABEL_FADE_FROM = 0.8;
const LABEL_ZOOM = 1.2;
const FEW_NODES = 40;
const NARROW_WIDTH = 400;
const LABEL_MAX_CHARS = 40;
// A press that moves less than this, in pixels, is a click.
const CLICK_SLOP = 4;
// How close to a document, in pixels, the pointer has to be to pick it.
const HIT_SLOP = 6;
const FIT_PADDING = 40;
// A map that is mostly new settles out of sight before it shows: up to this
// long, in slices of this many milliseconds per frame, until it moves this
// little.
const WARM_MS = 1500;
const WARM_SLICE_MS = 12;
const WARM_ALPHA = 0.05;
// Bringing a document into focus zooms in at least this far, and far enough
// that its shortest link is this many pixels long on screen.
const FOCUS_ZOOM = 1.5;
const FOCUS_LINK_PX = 90;
// How much each zoom button scales the map.
const ZOOM_STEP = 1.4;
// How long a zoom, a fit or a jump to a document takes, and how long
// lighting documents up or dimming them takes, in milliseconds.
const ZOOM_MS = 300;
const FADE_MS = 150;
// The ring that marks a document just brought into focus.
const PULSE_MS = 700;
const PULSE_REACH = 18;
const FONT = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const TITLE_HEIGHT = 15;
// The second line of the card on the document in focus.
const SUBTITLE_FONT =
	'11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const SUBTITLE_HEIGHT = 14;
// The lines of properties under it.
const PROPERTY_HEIGHT = 16;
const PROPERTIES_GAP = 5;
const PROPERTY_COLUMN_GAP = 8;
const PROPERTY_LABEL_MAX_CHARS = 24;
// A relation's name sits this far along its line from the document in
// focus, and needs this much more line than its own width.
const RELATION_AT = 0.65;
const RELATION_ROOM = 48;
// A document the keyboard moves to is brought into view when it lands
// this close to an edge.
const KEY_MARGIN = 60;
// A map that gets this much wider or narrower at once, as when a peek opens
// beside it, glides to its new view.
const RESIZE_JUMP = 100;
// At rest, each cell of the screen this size titles its most linked
// document, once that document is drawn at least this big, so the map has
// landmarks before anyone zooms in.
const TITLE_CELL = 100;
const LANDMARK_RADIUS = 5;
// How much the document under the pointer grows.
const HOVER_GROWTH = 0.35;
// How fast a flung pan slows down, per 16 ms frame.
const FLING_FRICTION = 0.92;
// Room kept clear around each title so neighbors don't touch.
const TITLE_GAP = 4;

// A document with an icon shows it in place of its dot once the dot is drawn
// at least this big, and next to its title otherwise.
const ICON_NODE_PX = 12;
const TITLE_ICON_PX = 14;
const TITLE_ICON_GAP = 4;

// Around an open document, the ones past its direct links rest at this much
// of the way from dimmed to lit, and links stand out as much as they matter.
const FAR_LIT = 0.3;
const DIRECT_LINK_ALPHA = 0.32;
const FAR_LINK_ALPHA = 0.1;
// The most of the map's width a title takes there.
const SMALL_TITLE_ROOM = 0.6;

function easeOut( t ) {
	return 1 - Math.pow( 1 - t, 3 );
}

function lerp( from, to, t ) {
	return from + ( to - from ) * t;
}

// What is lit: the document under the pointer or in focus and its
// neighbors, or what a search found. Stepping through a search keeps the
// other matches lit next to the one in focus.
function litState( scene ) {
	// The keyboard's document only counts while the map has focus.
	const keyId = scene.hasFocus ? scene.keyId : null;
	const activeId = scene.hoverId ?? keyId ?? scene.focusId;
	if ( ! activeId ) {
		return { activeId, set: scene.highlight };
	}
	const neighbors = scene.neighbors.get( activeId ) ?? new Set();
	if ( scene.hoverId || keyId || ! scene.highlight ) {
		return { activeId, set: neighbors };
	}
	const cache = scene.focusLit;
	if ( cache?.focusId !== activeId || cache?.highlight !== scene.highlight ) {
		scene.focusLit = {
			focusId: activeId,
			highlight: scene.highlight,
			set: new Set( [ ...neighbors, ...scene.highlight ] ),
		};
	}
	return { activeId, set: scene.focusLit.set };
}

function isLitIn( state, id ) {
	return ! state.set || id === state.activeId || state.set.has( id );
}

// Whether the map is the small one around an open document, and this one is
// neither that document nor linked to it.
function isFar( { centerId, neighbors }, id ) {
	return (
		centerId !== null &&
		id !== centerId &&
		! neighbors.get( centerId )?.has( id )
	);
}

function linkAlpha( state, link, centerId ) {
	if (
		state.activeId &&
		( link.source.id === state.activeId ||
			link.target.id === state.activeId )
	) {
		return 0.8;
	}
	if ( centerId !== null && ! state.activeId ) {
		return link.source.id === centerId || link.target.id === centerId
			? DIRECT_LINK_ALPHA
			: FAR_LINK_ALPHA;
	}
	return isLitIn( state, link.source.id ) && isLitIn( state, link.target.id )
		? 0.16
		: 0.04;
}

// Whether a document's title shows because of what is lit.
function isTitledIn( state, id ) {
	if ( id === state.activeId ) {
		return true;
	}
	return (
		!! state.set &&
		state.set.has( id ) &&
		( !! state.activeId || state.set.size <= FEW_NODES )
	);
}

export function nodeRadius( node ) {
	return 3 + Math.min( 9, Math.sqrt( node.degree ?? 0 ) * 1.6 );
}

// The first solid background behind the element, for the title halos.
function backgroundOf( element ) {
	for ( let node = element; node; node = node.parentElement ) {
		const color = window.getComputedStyle( node ).backgroundColor;
		if ( color && color !== 'transparent' && ! color.endsWith( ', 0)' ) ) {
			return color;
		}
	}
	return '#fff';
}

function readColors( element ) {
	const style = window.getComputedStyle( element );
	const read = ( name ) => style.getPropertyValue( name ).trim();
	const outside = read( '--cortext-option-gray-fg' ) || '#757575';
	return {
		collections: Array.from(
			{ length: COLLECTION_COLORS },
			( _, index ) => read( `--cortext-collection-${ index }` ) || outside
		),
		outside,
		text: style.color,
		surface: backgroundOf( element ),
		accent: read( '--wp-components-color-accent' ) || style.color,
	};
}

function truncate( text, max = LABEL_MAX_CHARS ) {
	return text.length > max ? `${ text.slice( 0, max - 1 ) }…` : text;
}

// The view that puts `node` in the middle at zoom `k`.
function centerOn( node, k, { width, height } ) {
	return { x: width / 2 - node.x * k, y: height / 2 - node.y * k, k };
}

// The zoom for bringing `node` into focus: close enough that its shortest
// link has room for titles and relation names, but with every neighbor still
// in view, and never further out than the view already is.
function focusZoom( node, { neighbors, nodes, transform, size } ) {
	const linked = nodes.filter( ( other ) =>
		neighbors.get( node.id )?.has( other.id )
	);
	if ( ! linked.length || ! size.width ) {
		return Math.max( transform.k, FOCUS_ZOOM );
	}
	let shortest = Infinity;
	let reach = 0;
	linked.forEach( ( other ) => {
		const distance = Math.hypot( other.x - node.x, other.y - node.y );
		shortest = Math.min( shortest, distance );
		reach = Math.max( reach, distance );
	} );
	const roomy = FOCUS_LINK_PX / Math.max( 1, shortest );
	const inView =
		( Math.min( size.width, size.height ) / 2 - FIT_PADDING ) /
		Math.max( 1, reach );
	return Math.min(
		MAX_ZOOM,
		Math.max( transform.k, FOCUS_ZOOM, Math.min( roomy, inView ) )
	);
}

function fitTransform( nodes, width, height ) {
	if ( ! nodes.length || ! width || ! height ) {
		return { x: width / 2, y: height / 2, k: 1 };
	}
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	nodes.forEach( ( node ) => {
		minX = Math.min( minX, node.x );
		minY = Math.min( minY, node.y );
		maxX = Math.max( maxX, node.x );
		maxY = Math.max( maxY, node.y );
	} );
	const k = Math.min(
		2,
		Math.max(
			MIN_ZOOM,
			Math.min(
				( width - FIT_PADDING * 2 ) / Math.max( 1, maxX - minX ),
				( height - FIT_PADDING * 2 ) / Math.max( 1, maxY - minY )
			)
		)
	);
	return {
		x: width / 2 - ( ( minX + maxX ) / 2 ) * k,
		y: height / 2 - ( ( minY + maxY ) / 2 ) * k,
		k,
	};
}

// A force-directed map of documents and their links, drawn on a canvas.
// Hovering a document lights up its neighbors, dragging moves it, a click
// opens it, the wheel zooms and dragging the background pans. `focusId`
// brings one document to the middle and keeps it lit; `highlightIds` lights
// a set of documents, such as the ones a search finds. `centerId` makes it the
// small map around an open document, held in the middle: that one is filled
// with the accent, and shows its title until another document is in focus.
export default function GraphCanvas( {
	nodes,
	edges,
	centerId = null,
	focusId = null,
	focusKey = 0,
	fitKey = null,
	highlightIds = null,
	subtitles,
	showControls = false,
	relationNames = false,
	showIcons = true,
	showProperties = true,
	onOpen,
	onClear,
	label,
} ) {
	const wrapperRef = useRef( null );
	const canvasRef = useRef( null );
	const reduceMotion = useReducedMotion();
	const onOpenRef = useRef( onOpen );
	onOpenRef.current = onOpen;
	const onClearRef = useRef( onClear );
	onClearRef.current = onClear;
	const instanceId = useInstanceId( GraphCanvas, 'cortext-graph-canvas' );
	// What the keyboard is on, read out to screen readers.
	const [ announcement, setAnnouncement ] = useState( null );
	const [ cardId, setCardId ] = useState( null );

	// Everything the drawing reads. Kept out of React state so a frame never
	// waits on a render.
	const sceneRef = useRef( {
		showControls,
		subtitles,
		nodes: [],
		links: [],
		neighbors: new Map(),
		simulation: null,
		transform: { x: 0, y: 0, k: 1 },
		size: { width: 0, height: 0 },
		userMoved: false,
		hoverId: null,
		focusId: null,
		highlight: null,
		centerId: null,
		colors: null,
		frame: 0,
		lastPaint: 0,
		zoomAnimation: null,
		draw: () => {},
	} );

	// Canvas size, drawing and pointer handling, set up once.
	useEffect( () => {
		const scene = sceneRef.current;
		const canvas = canvasRef.current;
		const wrapper = wrapperRef.current;
		const context = canvas.getContext( '2d' );
		scene.colors = readColors( wrapper );

		const paint = () => {
			scene.frame = 0;
			const now = window.performance.now();
			let moving = false;

			// A flung pan keeps sliding and slows down.
			const fling = scene.fling;
			if ( fling ) {
				const elapsed = Math.min( 50, now - fling.last );
				fling.last = now;
				scene.transform.x += fling.vx * elapsed;
				scene.transform.y += fling.vy * elapsed;
				const decay = Math.pow( FLING_FRICTION, elapsed / 16 );
				fling.vx *= decay;
				fling.vy *= decay;
				if ( Math.hypot( fling.vx, fling.vy ) < 0.02 ) {
					scene.fling = null;
				} else {
					moving = true;
				}
			}

			// A zoom, a fit or a jump to a document glides to where it goes.
			const animation = scene.zoomAnimation;
			if ( animation ) {
				const t = Math.min( 1, ( now - animation.start ) / ZOOM_MS );
				const eased = easeOut( t );
				scene.transform = {
					x: lerp( animation.from.x, animation.to.x, eased ),
					y: lerp( animation.from.y, animation.to.y, eased ),
					k: lerp( animation.from.k, animation.to.k, eased ),
				};
				if ( t < 1 ) {
					moving = true;
				} else {
					scene.zoomAnimation = null;
				}
			}

			// Lighting documents up or dimming them fades: each document,
			// title and link eases from where it is on screen toward its
			// target, so a new change mid-fade carries on from there.
			const lit = litState( scene );
			const elapsed = scene.lastPaint ? now - scene.lastPaint : 16;
			const step = scene.reduceMotion
				? 1
				: Math.min( 1, Math.min( 50, elapsed ) / FADE_MS );
			let fading = false;
			// Eases `item[ prop ]`, kept on the node or link itself, toward
			// `target`.
			const ease = ( item, prop, target ) => {
				const current = item[ prop ] ?? target;
				const next =
					current +
					Math.max( -step, Math.min( step, target - current ) );
				item[ prop ] = next;
				if ( next !== target ) {
					fading = true;
				}
				return next;
			};

			const { width, height } = scene.size;
			const { x, y, k } = scene.transform;
			const ratio = window.devicePixelRatio || 1;
			const colors = scene.colors;
			const activeId = lit.activeId;
			if ( activeId !== scene.reportedId ) {
				scene.reportedId = activeId;
				setCardId( activeId );
			}

			context.setTransform( ratio, 0, 0, ratio, 0, 0 );
			context.clearRect( 0, 0, width, height );
			context.translate( x, y );
			context.scale( k, k );

			const drawLink = ( link, color, alpha, lineWidth ) => {
				context.strokeStyle = color;
				context.globalAlpha = alpha;
				context.lineWidth = lineWidth;
				context.setLineDash(
					link.type === 'parent' ? [ 4 / k, 3 / k ] : []
				);
				context.beginPath();
				context.moveTo( link.source.x, link.source.y );
				context.lineTo( link.target.x, link.target.y );
				context.stroke();
			};
			const drawIconAt = ( icon, cx, cy, size ) =>
				drawIcon( context, icon, {
					x: cx,
					y: cy,
					size,
					color: colors.text,
					onLoad: scene.draw,
				} );
			// A document whose dot isn't its icon wears it before its title.
			const titleIconOf = ( node ) =>
				scene.showIcons && node.iconData && ! node.asIcon
					? node.iconData
					: null;
			const drawTitleIcon = ( icon, left, middle ) =>
				drawIconAt(
					icon,
					left + TITLE_ICON_PX / 2,
					middle,
					TITLE_ICON_PX
				);
			const drawNode = ( node, radius, alpha, ringed ) => {
				context.globalAlpha = alpha;
				const isOpen = node.id === scene.centerId;
				const color = isOpen
					? colors.accent
					: colors.collections[ node.color ] ?? colors.outside;
				const circle = () => {
					context.beginPath();
					context.arc( node.x, node.y, radius, 0, Math.PI * 2 );
				};
				// Close enough, a document with an icon shows it, ringed in
				// its collection's color. Its resting size decides, so
				// pointing at it doesn't swap the dot for the icon.
				node.asIcon = false;
				if (
					! isOpen &&
					scene.showIcons &&
					node.iconData &&
					nodeRadius( node ) * k >= ICON_NODE_PX
				) {
					context.fillStyle = colors.surface;
					circle();
					context.fill();
					context.fillStyle = colors.text;
					node.asIcon = drawIconAt(
						node.iconData,
						node.x,
						node.y,
						radius * ( node.iconData.type === 'image' ? 2 : 1.3 )
					);
				}
				circle();
				if ( ! node.asIcon ) {
					context.fillStyle = color;
					context.fill();
				}
				if ( ringed && scene.centerId !== null ) {
					// A gap keeps the ring in sight around the open document
					// and around the ones close in color to the accent.
					context.beginPath();
					context.arc(
						node.x,
						node.y,
						radius + 3 / k,
						0,
						Math.PI * 2
					);
				}
				if ( ringed || node.asIcon ) {
					context.lineWidth = 2 / k;
					context.strokeStyle = ringed ? colors.accent : color;
					context.stroke();
				}
			};
			// Documents a filter just took away fade out where they were.
			const leaving = scene.leaving;
			if ( leaving ) {
				const left = ease( leaving, 'shownLeft', 0 );
				leaving.links.forEach( ( link ) =>
					drawLink( link, colors.text, 0.16 * left, 1 / k )
				);
				leaving.nodes.forEach( ( node ) =>
					drawNode(
						node,
						nodeRadius( node ) * ( 0.5 + 0.5 * left ),
						left,
						false
					)
				);
				if ( left === 0 ) {
					scene.leaving = null;
				}
			}
			// The links of the document in focus go on top of the rest.
			const frontLinks = [];
			scene.links.forEach( ( link ) => {
				const touches =
					activeId &&
					( link.source.id === activeId ||
						link.target.id === activeId );
				// The accent stays until the link has faded back, so letting go
				// of a document doesn't flash its links dark.
				const active = ease( link, 'shownActive', touches ? 1 : 0 );
				// A link fades in with the documents it joins.
				const alpha =
					ease(
						link,
						'shownAlpha',
						linkAlpha( lit, link, scene.centerId )
					) *
					Math.min(
						link.source.shownEnter ?? 1,
						link.target.shownEnter ?? 1
					);
				if ( active > 0 ) {
					frontLinks.push( { link, alpha } );
					return;
				}
				drawLink( link, colors.text, alpha, 1 / k );
			} );
			frontLinks.forEach( ( { link, alpha } ) =>
				drawLink( link, colors.accent, alpha, 1.5 / k )
			);
			context.setLineDash( [] );

			let allTitles = 0;
			if ( width >= NARROW_WIDTH ) {
				allTitles =
					scene.nodes.length <= FEW_NODES
						? 1
						: Math.min(
								1,
								Math.max(
									0,
									( k - LABEL_FADE_FROM ) /
										( LABEL_ZOOM - LABEL_FADE_FROM )
								)
						  );
			}
			const titles = [];
			// Where each card in focus sits on screen, to keep its document
			// under the pointer while the pointer is on it.
			scene.cards = new Map();
			// The titles on screen, top one first, so pointing at a title
			// points at its document.
			scene.titleBoxes = [];
			// The document under the pointer grows and goes on top.
			let frontNode = null;
			let smallTitle = null;
			scene.nodes.forEach( ( node ) => {
				// A document a filter just brought back fades and grows in.
				const enter = ease( node, 'shownEnter', 1 );
				const radius =
					nodeRadius( node ) *
					( 0.5 + 0.5 * enter ) *
					( 1 +
						HOVER_GROWTH *
							ease(
								node,
								'shownHover',
								node.id === activeId ? 1 : 0
							) );
				const isActive = node.id === activeId;
				const isOpen = node.id === scene.centerId;
				// The open document never dims. The ones past its direct
				// links rest faint, until they are lit.
				let litTarget = isOpen || isLitIn( lit, node.id ) ? 1 : 0;
				if ( ! activeId && isFar( scene, node.id ) ) {
					litTarget = FAR_LIT;
				}
				const nodeAlpha =
					enter *
					lerp( 0.15, 1, ease( node, 'shownLit', litTarget ) );
				if ( isActive ) {
					frontNode = { node, radius, alpha: nodeAlpha, isActive };
				} else {
					drawNode( node, radius, nodeAlpha, isActive );
				}

				// The small map has room for one title. The last one goes
				// at once and the new one fades in.
				if ( scene.centerId !== null ) {
					if ( node.id === ( activeId ?? scene.centerId ) ) {
						smallTitle = {
							node,
							// Past its ring.
							radius: radius * k + ( isActive ? 4 : 1 ),
							alpha: nodeAlpha * ease( node, 'shownTitle', 1 ),
						};
					} else {
						node.shownTitle = 0;
					}
					return;
				}

				let titleAlpha =
					0.9 *
					nodeAlpha *
					Math.max(
						allTitles,
						ease(
							node,
							'shownTitle',
							isTitledIn( lit, node.id ) ? 1 : 0
						)
					);
				// A landmark: titled only if it's the most linked in its cell.
				// It's a floor, so other titles fading in or out never dip
				// below it.
				// A landmark that loses its cell falls back to its own fade.
				const ownAlpha = titleAlpha;
				let landmark = false;
				if (
					width >= NARROW_WIDTH &&
					isLitIn( lit, node.id ) &&
					radius * k >= LANDMARK_RADIUS &&
					0.9 * nodeAlpha > titleAlpha
				) {
					titleAlpha = 0.9 * nodeAlpha;
					landmark = true;
				}
				// Only titles that land on the canvas.
				const sx = x + node.x * k;
				const sy = y + ( node.y + radius ) * k + 2;
				if (
					titleAlpha > 0.01 &&
					sx > -200 &&
					sx < width + 200 &&
					sy > -TITLE_HEIGHT &&
					sy < height
				) {
					// The card of the document under the pointer or keys
					// always shows.
					let rank = node.degree ?? 0;
					if ( isActive ) {
						rank += 1e6;
					} else if ( isTitledIn( lit, node.id ) ) {
						rank += 1e3;
					}
					titles.push( {
						node,
						alpha: titleAlpha,
						ownAlpha,
						sx,
						sy,
						rank,
						landmark,
						pill: isActive,
					} );
				}
			} );
			if ( frontNode ) {
				drawNode(
					frontNode.node,
					frontNode.radius,
					frontNode.alpha,
					frontNode.isActive
				);
			}
			const pulse = scene.pulse;
			if ( pulse ) {
				const t = ( now - pulse.start ) / PULSE_MS;
				if ( t >= 1 ) {
					scene.pulse = null;
				} else {
					moving = true;
					if ( t > 0 ) {
						context.globalAlpha = 1 - t;
						context.lineWidth = 2 / k;
						context.strokeStyle = colors.accent;
						context.beginPath();
						context.arc(
							pulse.node.x,
							pulse.node.y,
							nodeRadius( pulse.node ) +
								( PULSE_REACH * easeOut( t ) ) / k,
							0,
							Math.PI * 2
						);
						context.stroke();
					}
				}
			}

			// Titles go on top of every document, the most important first.
			// One that would cover a title already placed is left out; it
			// shows on hover or closer in.
			context.setTransform( ratio, 0, 0, ratio, 0, 0 );
			context.font = FONT;
			context.textAlign = 'center';
			context.textBaseline = 'top';
			context.lineWidth = 3;
			context.lineJoin = 'round';
			const placed = [];
			if ( smallTitle ) {
				const { node, radius, alpha } = smallTitle;
				context.font = SUBTITLE_FONT;
				const room = Math.round( width * SMALL_TITLE_ROOM );
				if ( node.smallTitleRoom !== room ) {
					node.smallTitleRoom = room;
					node.smallTitle = fitText(
						node.title,
						room,
						( text ) => context.measureText( text ).width
					);
				}
				// One that can't be loaded leaves no gap.
				let titleIcon = titleIconOf( node );
				if (
					titleIcon &&
					! isIconDrawable( titleIcon, {
						color: colors.text,
						onLoad: scene.draw,
					} )
				) {
					titleIcon = null;
				}
				const textWidth = context.measureText( node.smallTitle ).width;
				const box = placeTitle( {
					node: { x: x + node.x * k, y: y + node.y * k, radius },
					width: textWidth,
					iconRoom: titleIcon ? TITLE_ICON_PX + TITLE_ICON_GAP : 0,
					height: SUBTITLE_HEIGHT,
					size: scene.size,
					others: scene.nodes
						.filter( ( other ) => other !== node )
						.map( ( other ) => ( {
							x: x + other.x * k,
							y: y + other.y * k,
							radius: nodeRadius( other ) * k,
							isOpen: other.id === scene.centerId,
						} ) ),
					previous: node.titleSide,
				} );
				node.titleSide = box?.side;
				if ( box ) {
					const textX = box.textLeft + textWidth / 2;
					context.globalAlpha = alpha;
					context.strokeStyle = colors.surface;
					context.strokeText( node.smallTitle, textX, box.top + 1 );
					context.fillStyle = colors.text;
					context.fillText( node.smallTitle, textX, box.top + 1 );
					if ( titleIcon ) {
						drawTitleIcon(
							titleIcon,
							box.left,
							box.top + SUBTITLE_HEIGHT / 2
						);
					}
				}
				context.font = FONT;
			}
			const usedCells = new Set();
			titles
				.sort( ( a, b ) => b.rank - a.rank )
				.forEach( ( title ) => {
					const { node, sx, sy, landmark, pill } = title;
					let { alpha } = title;
					const cell = `${ Math.floor(
						sx / TITLE_CELL
					) }:${ Math.floor( sy / TITLE_CELL ) }`;
					if ( landmark && usedCells.has( cell ) ) {
						if ( title.ownAlpha <= 0.01 ) {
							return;
						}
						alpha = title.ownAlpha;
					}
					const text = truncate( node.title );
					if ( node.titleText !== text ) {
						node.titleText = text;
						node.titleWidth = context.measureText( text ).width;
					}
					// The card in focus adds a line: collection and links.
					const subtitle = pill
						? scene.subtitles.get( node.id )
						: null;
					const titleIcon = titleIconOf( node );
					const iconRoom = titleIcon
						? TITLE_ICON_PX + TITLE_ICON_GAP
						: 0;
					let cardWidth = node.titleWidth + iconRoom;
					if ( subtitle ) {
						context.font = SUBTITLE_FONT;
						cardWidth = Math.max(
							cardWidth,
							context.measureText( subtitle ).width
						);
						context.font = FONT;
					}
					// Its properties open the card further once they arrive.
					const properties =
						pill && scene.properties?.id === node.id
							? scene.properties
							: null;
					const opened = properties
						? ease( properties, 'shown', 1 )
						: 0;
					if ( properties ) {
						context.font = SUBTITLE_FONT;
						properties.labelWidth ??= Math.max(
							...properties.lines.map(
								( { label: name } ) =>
									context.measureText( name ).width
							)
						);
						properties.width ??=
							properties.labelWidth +
							PROPERTY_COLUMN_GAP +
							Math.max(
								...properties.lines.map(
									( { value } ) =>
										context.measureText( value ).width
								)
							);
						cardWidth = Math.max(
							cardWidth,
							lerp( cardWidth, properties.width, opened )
						);
						context.font = FONT;
					}
					const propertiesHeight = properties
						? opened *
						  ( PROPERTIES_GAP +
								properties.lines.length * PROPERTY_HEIGHT )
						: 0;
					const box = {
						left: sx - cardWidth / 2 - TITLE_GAP,
						right: sx + cardWidth / 2 + TITLE_GAP,
						top: sy - TITLE_GAP / 2,
						bottom:
							sy +
							TITLE_HEIGHT +
							( subtitle ? SUBTITLE_HEIGHT : 0 ) +
							propertiesHeight +
							TITLE_GAP / 2,
					};
					const overlaps = placed.some(
						( other ) =>
							box.left < other.right &&
							box.right > other.left &&
							box.top < other.bottom &&
							box.bottom > other.top
					);
					if ( overlaps ) {
						return;
					}
					placed.push( box );
					usedCells.add( cell );
					if ( alpha > 0.1 ) {
						scene.titleBoxes.push( { node, box } );
					}
					context.globalAlpha = alpha;
					if ( pill ) {
						// From the dot down, so the gap above it counts too.
						scene.cards.set( node.id, {
							...box,
							top: y + node.y * k,
						} );
						// The title in focus sits on a card of its own.
						context.save();
						context.shadowColor = 'rgba(0, 0, 0, 0.12)';
						context.shadowBlur = 6;
						context.shadowOffsetY = 1;
						context.fillStyle = colors.surface;
						context.beginPath();
						context.roundRect(
							box.left,
							box.top - 1,
							box.right - box.left,
							box.bottom - box.top + 2,
							4
						);
						context.fill();
						context.restore();
					} else {
						// A halo in the background color keeps titles
						// readable where links cross them.
						context.strokeStyle = colors.surface;
						context.strokeText( text, sx + iconRoom / 2, sy );
					}
					context.fillStyle = colors.text;
					const textX = sx + iconRoom / 2;
					context.fillText( text, textX, sy );
					if ( titleIcon ) {
						drawTitleIcon(
							titleIcon,
							textX - node.titleWidth / 2 - iconRoom,
							sy + TITLE_HEIGHT / 2 - 1
						);
						context.font = FONT;
						context.textAlign = 'center';
						context.textBaseline = 'top';
					}
					if ( subtitle ) {
						context.font = SUBTITLE_FONT;
						context.globalAlpha = alpha * 0.65;
						context.fillText( subtitle, sx, sy + TITLE_HEIGHT );
						context.font = FONT;
					}
					if ( properties ) {
						context.font = SUBTITLE_FONT;
						context.textAlign = 'left';
						const left = sx - properties.width / 2;
						const top =
							sy +
							TITLE_HEIGHT +
							( subtitle ? SUBTITLE_HEIGHT : 0 ) +
							PROPERTIES_GAP;
						properties.lines.forEach( ( line, index ) => {
							const lineY = top + index * PROPERTY_HEIGHT;
							context.globalAlpha = alpha * opened * 0.65;
							context.fillText( line.label, left, lineY );
							context.globalAlpha = alpha * opened;
							context.fillText(
								line.value,
								left +
									properties.labelWidth +
									PROPERTY_COLUMN_GAP,
								lineY
							);
						} );
						context.textAlign = 'center';
						context.font = FONT;
					}
				} );

			// The relations of the document in focus say what they are, read
			// from its side, on a small card toward the other end, where a
			// star of links has room. A name that doesn't fit its line, or
			// would cover a document or a title, is left out.
			if ( scene.relationNames && activeId ) {
				context.font = SUBTITLE_FONT;
				context.textBaseline = 'middle';
				const toScreen = ( node ) => [ x + node.x * k, y + node.y * k ];
				// The documents at either end count as taken.
				const dots = [];
				frontLinks.forEach( ( { link } ) =>
					[ link.source, link.target ].forEach( ( node ) => {
						const [ nx, ny ] = toScreen( node );
						const r = nodeRadius( node ) * k + 2;
						dots.push( {
							left: nx - r,
							right: nx + r,
							top: ny - r,
							bottom: ny + r,
						} );
					} )
				);
				const overlapsAny = ( box, boxes ) =>
					boxes.some(
						( other ) =>
							box.left < other.right &&
							box.right > other.left &&
							box.top < other.bottom &&
							box.bottom > other.top
					);
				frontLinks.forEach( ( { link } ) => {
					const name = relationName( link, activeId );
					if ( ! name ) {
						return;
					}
					const from =
						link.source.id === activeId ? link.source : link.target;
					const to = from === link.source ? link.target : link.source;
					const [ fx, fy ] = toScreen( from );
					const [ tx, ty ] = toScreen( to );
					const nameWidth = context.measureText( name ).width;
					const length = Math.hypot( tx - fx, ty - fy );
					if ( length < nameWidth + RELATION_ROOM ) {
						return;
					}
					const mx = fx + ( tx - fx ) * RELATION_AT;
					const my = fy + ( ty - fy ) * RELATION_AT;
					const box = {
						left: mx - nameWidth / 2 - TITLE_GAP,
						right: mx + nameWidth / 2 + TITLE_GAP,
						top: my - SUBTITLE_HEIGHT / 2 - 1,
						bottom: my + SUBTITLE_HEIGHT / 2 + 1,
					};
					if (
						overlapsAny( box, placed ) ||
						overlapsAny( box, dots )
					) {
						return;
					}
					placed.push( box );
					context.globalAlpha = link.shownActive ?? 1;
					context.fillStyle = colors.surface;
					context.beginPath();
					context.roundRect(
						box.left,
						box.top,
						box.right - box.left,
						box.bottom - box.top,
						3
					);
					context.fill();
					context.lineWidth = 1;
					context.strokeStyle = colors.accent;
					context.globalAlpha = ( link.shownActive ?? 1 ) * 0.35;
					context.stroke();
					context.globalAlpha = link.shownActive ?? 1;
					context.fillStyle = colors.accent;
					context.fillText( name, mx, my );
				} );
				context.font = FONT;
				context.textBaseline = 'top';
			}
			context.globalAlpha = 1;

			if ( moving || fading ) {
				scene.lastPaint = now;
				scene.draw();
			} else {
				scene.lastPaint = 0;
			}
		};

		// Moves the map to `target`, gliding unless motion is reduced.
		scene.moveTo = ( target ) => {
			if ( scene.reduceMotion ) {
				scene.zoomAnimation = null;
				scene.transform = target;
			} else {
				scene.zoomAnimation = {
					from: { ...scene.transform },
					to: target,
					start: window.performance.now(),
				};
			}
			scene.draw();
		};

		scene.draw = () => {
			if ( ! scene.frame ) {
				scene.frame = window.requestAnimationFrame( paint );
			}
		};

		const resize = () => {
			const { width, height } = wrapper.getBoundingClientRect();
			const ratio = window.devicePixelRatio || 1;
			const before = scene.size;
			const jumped =
				before.width > 0 &&
				Math.abs( width - before.width ) > RESIZE_JUMP;
			scene.size = { width, height };
			canvas.width = Math.round( width * ratio );
			canvas.height = Math.round( height * ratio );
			canvas.style.width = `${ width }px`;
			canvas.style.height = `${ height }px`;
			const { transform } = scene;
			const focused = scene.nodes.find(
				( node ) => node.id === scene.focusId
			);
			let target = null;
			if ( scene.follow ) {
				target = centerOn( scene.follow, transform.k, scene.size );
			} else if ( ! scene.userMoved ) {
				target = fitTransform( scene.nodes, width, height );
			} else if (
				focused &&
				isInView( focused, transform, before ) &&
				! isInView(
					focused,
					transform,
					scene.size,
					jumped ? KEY_MARGIN : 0
				)
			) {
				// A map someone moved stays put, unless that would lose the
				// document they selected.
				target = centerOn( focused, transform.k, scene.size );
			}
			if ( target && ( jumped || scene.zoomAnimation ) ) {
				scene.moveTo( target );
			} else if ( target ) {
				scene.transform = target;
			}
			// Resizing the canvas clears it, so draw before it's seen empty.
			window.cancelAnimationFrame( scene.frame );
			paint();
		};
		const observer = new window.ResizeObserver( resize );
		observer.observe( wrapper );
		// A change of look or of light and dark repaints with its colors.
		const lookObserver = new window.MutationObserver( () => {
			scene.colors = readColors( wrapper );
			scene.draw();
		} );
		lookObserver.observe( document.documentElement, {
			attributes: true,
			attributeFilter: [
				'data-cortext-palette',
				'data-cortext-scheme',
				'data-cortext-interface',
			],
		} );

		const pointerAt = ( event ) => {
			const rect = canvas.getBoundingClientRect();
			const px = event.clientX - rect.left;
			const py = event.clientY - rect.top;
			const { x, y, k } = scene.transform;
			return { px, py, wx: ( px - x ) / k, wy: ( py - y ) / k };
		};
		const nodeAt = ( { px, py, wx, wy } ) => {
			const k = scene.transform.k;
			let best = null;
			let bestDistance = Infinity;
			scene.nodes.forEach( ( node ) => {
				const distance = Math.hypot( node.x - wx, node.y - wy );
				if (
					distance <= nodeRadius( node ) + HIT_SLOP / k &&
					distance < bestDistance
				) {
					best = node;
					bestDistance = distance;
				}
			} );
			// Off every dot, a title stands for its document.
			return (
				best ??
				scene.titleBoxes?.find(
					( { box } ) =>
						px >= box.left &&
						px <= box.right &&
						py >= box.top &&
						py <= box.bottom
				)?.node ??
				null
			);
		};
		// The document under the pointer keeps it while the pointer is
		// within the size it grew to or on its card, so its edge doesn't
		// flicker and a document overlapping it doesn't take over at every
		// pixel.
		const hoveredAt = ( point ) => {
			const current = scene.nodes.find(
				( node ) => node.id === scene.hoverId
			);
			const card = current && scene.cards?.get( current.id );
			if (
				current &&
				( Math.hypot( current.x - point.wx, current.y - point.wy ) <=
					nodeRadius( current ) * ( 1 + HOVER_GROWTH ) +
						HIT_SLOP / scene.transform.k ||
					( card &&
						point.px >= card.left &&
						point.px <= card.right &&
						point.py >= card.top &&
						point.py <= card.bottom ) )
			) {
				return current;
			}
			return nodeAt( point );
		};

		let press = null;
		const letGo = ( node ) => {
			if ( node.id !== scene.centerId ) {
				node.fx = null;
				node.fy = null;
			}
			scene.simulation?.alphaTarget( 0 );
		};
		// The one or two fingers on the map, or the mouse while pressed. Two
		// fingers pinch: the map follows the point halfway between them and
		// zooms around it.
		const pointers = new Map();
		const pinchAt = () => {
			const [ a, b ] = [ ...pointers.values() ];
			return {
				px: ( a.px + b.px ) / 2,
				py: ( a.py + b.py ) / 2,
				spread: Math.max( 1, Math.hypot( a.px - b.px, a.py - b.py ) ),
			};
		};
		const onPointerDown = ( event ) => {
			if ( event.button !== 0 || pointers.size === 2 ) {
				return;
			}
			const point = pointerAt( event );
			canvas.setPointerCapture( event.pointerId );
			scene.fling = null;
			pointers.set( event.pointerId, point );
			if ( pointers.size === 2 ) {
				if ( press?.node ) {
					letGo( press.node );
				}
				press = null;
				scene.zoomAnimation = null;
				return;
			}
			const node = hoveredAt( point );
			press = {
				node,
				startX: point.px,
				startY: point.py,
				lastX: point.px,
				lastY: point.py,
				lastTime: event.timeStamp,
				vx: 0,
				vy: 0,
				moved: false,
			};
			if ( node ) {
				node.fx = node.x;
				node.fy = node.y;
			}
		};
		const onPointerMove = ( event ) => {
			if ( pointers.size && ! pointers.has( event.pointerId ) ) {
				return;
			}
			const point = pointerAt( event );
			if ( pointers.size === 2 ) {
				const from = pinchAt();
				pointers.set( event.pointerId, point );
				const to = pinchAt();
				scene.transform.x += to.px - from.px;
				scene.transform.y += to.py - from.py;
				scene.zoomBy( to.spread / from.spread, to.px, to.py );
				return;
			}
			if ( pointers.size ) {
				pointers.set( event.pointerId, point );
			}
			if ( ! press ) {
				const node = hoveredAt( point );
				const hoverId = node?.id ?? null;
				canvas.style.cursor = node ? 'pointer' : 'grab';
				if ( hoverId !== scene.hoverId ) {
					scene.hoverId = hoverId;
					scene.draw();
				}
				return;
			}
			press.moved =
				press.moved ||
				Math.hypot( point.px - press.startX, point.py - press.startY ) >
					CLICK_SLOP;
			if ( ! press.moved ) {
				return;
			}
			if ( press.node ) {
				press.node.fx = point.wx;
				press.node.fy = point.wy;
				press.node.x = point.wx;
				press.node.y = point.wy;
				scene.userMoved = true;
				scene.follow = null;
				if ( scene.simulation && ! scene.reduceMotion ) {
					scene.simulation.alphaTarget( 0.3 ).restart();
				}
			} else {
				canvas.style.cursor = 'grabbing';
				scene.zoomAnimation = null;
				scene.transform.x += point.px - press.lastX;
				scene.transform.y += point.py - press.lastY;
				scene.userMoved = true;
				scene.follow = null;
				// Track the speed, so letting go can fling the map.
				const elapsed = Math.max( 1, event.timeStamp - press.lastTime );
				press.vx = ( point.px - press.lastX ) / elapsed;
				press.vy = ( point.py - press.lastY ) / elapsed;
			}
			press.lastTime = event.timeStamp;
			press.lastX = point.px;
			press.lastY = point.py;
			scene.draw();
		};
		// A cancelled press (a system gesture, lost capture) lets go of the
		// document without opening it.
		const onPointerUp = ( event ) => {
			const wasPinching = pointers.size === 2;
			if ( ! pointers.delete( event.pointerId ) ) {
				return;
			}
			if ( wasPinching ) {
				// The finger that stays keeps moving the map. Lifting it
				// doesn't count as a tap.
				const [ { px, py } ] = pointers.values();
				press = {
					node: null,
					lastX: px,
					lastY: py,
					lastTime: event.timeStamp,
					vx: 0,
					vy: 0,
					moved: true,
				};
				return;
			}
			const { node, moved, vx, vy, lastTime } = press;
			press = null;
			canvas.style.cursor = node ? 'pointer' : 'grab';
			if ( ! node ) {
				if ( ! moved && event.type === 'pointerup' ) {
					onClearRef.current?.();
				}
				// A pan let go while still moving keeps sliding.
				if (
					moved &&
					! scene.reduceMotion &&
					event.timeStamp - lastTime < 80 &&
					Math.hypot( vx, vy ) > 0.1
				) {
					scene.fling = {
						vx,
						vy,
						last: window.performance.now(),
					};
					scene.draw();
				}
				return;
			}
			letGo( node );
			if ( ! moved && event.type === 'pointerup' ) {
				onOpenRef.current?.( node );
			}
		};
		const onPointerLeave = () => {
			if ( scene.hoverId !== null && ! press ) {
				scene.hoverId = null;
				scene.draw();
			}
		};
		// Scales the map by `factor` around a point of the canvas. The wheel
		// zooms at once; the buttons glide.
		scene.zoomBy = ( factor, px, py, glide = false ) => {
			scene.fling = null;
			const { x, y, k } = scene.zoomAnimation?.to ?? scene.transform;
			const next = Math.min( MAX_ZOOM, Math.max( MIN_ZOOM, k * factor ) );
			const target = {
				x: px - ( ( px - x ) * next ) / k,
				y: py - ( ( py - y ) * next ) / k,
				k: next,
			};
			scene.userMoved = true;
			scene.follow = null;
			if ( glide ) {
				scene.moveTo( target );
				return;
			}
			scene.zoomAnimation = null;
			scene.transform = target;
			scene.draw();
		};
		scene.fit = () => {
			scene.userMoved = false;
			scene.follow = null;
			scene.fling = null;
			scene.moveTo(
				fitTransform( scene.nodes, scene.size.width, scene.size.height )
			);
		};
		// A map without zoom buttons sits in a panel that scrolls. There the
		// wheel scrolls the panel until the map has focus; a pinch, which
		// comes with Ctrl, always zooms.
		const onWheel = ( event ) => {
			if (
				! scene.showControls &&
				! event.ctrlKey &&
				! event.metaKey &&
				canvas.ownerDocument.activeElement !== canvas
			) {
				return;
			}
			event.preventDefault();
			const { px, py } = pointerAt( event );
			scene.zoomBy( Math.exp( -event.deltaY * 0.002 ), px, py );
		};

		// The keyboard moves between documents; see `closestToward`.
		const selectByKey = ( node ) => {
			scene.keyId = node.id;
			const { transform, size } = scene;
			if ( ! isInView( node, transform, size, KEY_MARGIN ) ) {
				scene.follow = null;
				scene.userMoved = true;
				scene.moveTo( centerOn( node, transform.k, size ) );
			}
			scene.draw();
			setAnnouncement( {
				id: node.id,
				text: [ node.title, scene.subtitles.get( node.id ) ]
					.filter( Boolean )
					.join( '. ' ),
			} );
		};
		const ARROWS = {
			ArrowUp: [ 0, -1 ],
			ArrowDown: [ 0, 1 ],
			ArrowLeft: [ -1, 0 ],
			ArrowRight: [ 1, 0 ],
		};
		const onKeyDown = ( event ) => {
			// Browser shortcuts like Cmd+Left keep working.
			if ( event.metaKey || event.ctrlKey || event.altKey ) {
				return;
			}
			const current = scene.nodes.find(
				( node ) => node.id === scene.keyId
			);
			const direction = ARROWS[ event.key ];
			if ( direction ) {
				event.preventDefault();
				if ( ! current ) {
					const start =
						scene.nodes.find(
							( node ) =>
								node.id === scene.focusId ||
								node.id === scene.centerId
						) ??
						scene.nodes.reduce(
							( most, node ) =>
								! most || node.degree > most.degree
									? node
									: most,
							null
						);
					if ( start ) {
						selectByKey( start );
					}
					return;
				}
				const next = closestToward(
					current,
					scene.nodes,
					direction,
					scene.neighbors.get( current.id ) ?? new Set()
				);
				if ( next ) {
					selectByKey( next );
				}
			} else if (
				( event.key === 'Enter' || event.key === ' ' ) &&
				current
			) {
				event.preventDefault();
				onOpenRef.current?.( current );
			} else if ( event.key === 'Escape' ) {
				scene.keyId = null;
				scene.draw();
				setAnnouncement( null );
				onClearRef.current?.();
			}
		};
		// Leaving the map keeps the keyboard's place for coming back.
		const onFocus = () => {
			scene.hasFocus = true;
			scene.draw();
		};
		const onBlur = () => {
			scene.hasFocus = false;
			scene.draw();
		};

		// A double click on the background zooms in there.
		const onDoubleClick = ( event ) => {
			const point = pointerAt( event );
			if ( ! nodeAt( point ) ) {
				scene.zoomBy( ZOOM_STEP, point.px, point.py, true );
			}
		};

		canvas.addEventListener( 'pointerdown', onPointerDown );
		canvas.addEventListener( 'pointermove', onPointerMove );
		canvas.addEventListener( 'pointerup', onPointerUp );
		canvas.addEventListener( 'pointercancel', onPointerUp );
		canvas.addEventListener( 'pointerleave', onPointerLeave );
		canvas.addEventListener( 'wheel', onWheel, { passive: false } );
		canvas.addEventListener( 'dblclick', onDoubleClick );
		canvas.addEventListener( 'keydown', onKeyDown );
		canvas.addEventListener( 'focus', onFocus );
		canvas.addEventListener( 'blur', onBlur );

		return () => {
			observer.disconnect();
			lookObserver.disconnect();
			canvas.removeEventListener( 'pointerdown', onPointerDown );
			canvas.removeEventListener( 'pointermove', onPointerMove );
			canvas.removeEventListener( 'pointerup', onPointerUp );
			canvas.removeEventListener( 'pointercancel', onPointerUp );
			canvas.removeEventListener( 'pointerleave', onPointerLeave );
			canvas.removeEventListener( 'wheel', onWheel );
			canvas.removeEventListener( 'dblclick', onDoubleClick );
			canvas.removeEventListener( 'keydown', onKeyDown );
			canvas.removeEventListener( 'focus', onFocus );
			canvas.removeEventListener( 'blur', onBlur );
			window.cancelAnimationFrame( scene.frame );
			scene.frame = 0;
		};
	}, [] );

	// The layout. Documents that stay keep their place when the graph reloads.
	useEffect( () => {
		const scene = sceneRef.current;
		const previous = new Map(
			scene.nodes.map( ( node ) => [ node.id, node ] )
		);
		// Where every document was last seen, so one a filter took away comes
		// back to its place.
		scene.places ??= new Map();
		previous.forEach( ( { x, y }, id ) =>
			scene.places.set( id, { x, y } )
		);
		const simNodes = nodes.map( ( node ) => {
			const before =
				previous.get( node.id ) ?? scene.places.get( node.id );
			return {
				...node,
				iconData: parseNodeIcon( node ),
				x: before?.x,
				y: before?.y,
				vx: before?.vx,
				vy: before?.vy,
			};
		} );
		const center = simNodes.find( ( node ) => node.id === centerId );
		if ( center ) {
			center.fx = 0;
			center.fy = 0;
		}
		const byId = new Map( simNodes.map( ( node ) => [ node.id, node ] ) );
		const links = edges
			.filter(
				( edge ) => byId.has( edge.source ) && byId.has( edge.target )
			)
			.map( ( edge ) => ( { ...edge } ) );

		const neighbors = new Map(
			simNodes.map( ( node ) => [ node.id, new Set() ] )
		);
		links.forEach( ( { source, target } ) => {
			neighbors.get( source ).add( target );
			neighbors.get( target ).add( source );
		} );

		// Documents new to a map already on screen fade in; the ones gone
		// fade out where they were.
		if ( previous.size && ! reduceMotion ) {
			simNodes.forEach( ( node ) => {
				if ( ! previous.has( node.id ) ) {
					node.shownEnter = 0;
				}
			} );
			const gone = [ ...previous.values() ].filter(
				( node ) => ! byId.has( node.id )
			);
			if ( gone.length ) {
				const goneIds = new Set( gone.map( ( node ) => node.id ) );
				scene.leaving = {
					shownLeft: 1,
					nodes: gone,
					links: scene.links.filter(
						( link ) =>
							goneIds.has( link.source.id ) ||
							goneIds.has( link.target.id )
					),
				};
			}
		}

		scene.simulation?.stop();
		scene.nodes = simNodes;
		scene.links = links;
		scene.neighbors = neighbors;
		scene.centerId = centerId;
		scene.reduceMotion = reduceMotion;

		const simulation = forceSimulation( simNodes )
			.force(
				'link',
				forceLink( links )
					.id( ( node ) => node.id )
					.distance( 40 )
			)
			.force(
				'charge',
				forceManyBody().strength( -80 ).distanceMax( 500 )
			)
			.force( 'x', forceX( 0 ).strength( 0.04 ) )
			.force( 'y', forceY( 0 ).strength( 0.04 ) )
			.force(
				'collide',
				forceCollide( ( node ) => nodeRadius( node ) + 2 )
			);
		// A reload or a filter that only keeps documents already on the map
		// nudges the layout instead of shaking it up from scratch.
		if (
			previous.size &&
			simNodes.every( ( node ) => scene.places.has( node.id ) )
		) {
			simulation.alpha( 0.3 );
		}
		scene.simulation = simulation;

		// The document followed, if any, is the one from the last load.
		if ( scene.follow ) {
			scene.follow =
				simNodes.find( ( node ) => node.id === scene.follow.id ) ??
				null;
		}
		const settle = () => {
			// While the layout settles the map keeps the document in focus in
			// the middle, or everything in view, until someone moves it.
			if ( ! scene.zoomAnimation ) {
				if ( scene.follow ) {
					scene.transform = centerOn(
						scene.follow,
						scene.transform.k,
						scene.size
					);
				} else if ( ! scene.userMoved ) {
					const { width, height } = scene.size;
					scene.transform = fitTransform( simNodes, width, height );
				}
			}
			scene.draw();
		};

		const canvas = canvasRef.current;
		let warming = 0;
		const newcomers = simNodes.filter(
			( node ) => ! scene.places.has( node.id )
		).length;
		if ( reduceMotion ) {
			// Lay it out in one go and draw the result, with no movement.
			simulation.stop();
			simulation.tick( 300 );
			settle();
		} else if ( newcomers > simNodes.length / 2 ) {
			// A map that is mostly new would fly in from the middle. It
			// settles hidden, a slice per frame, then fades in in place.
			simulation.stop();
			canvas.style.opacity = '0';
			const started = window.performance.now();
			const warm = () => {
				const slice = window.performance.now();
				while (
					simulation.alpha() > WARM_ALPHA &&
					window.performance.now() - slice < WARM_SLICE_MS
				) {
					simulation.tick();
				}
				if (
					simulation.alpha() > WARM_ALPHA &&
					window.performance.now() - started < WARM_MS
				) {
					warming = window.requestAnimationFrame( warm );
					return;
				}
				warming = 0;
				settle();
				canvas.style.opacity = '';
				simulation.on( 'tick', settle ).restart();
			};
			warming = window.requestAnimationFrame( warm );
		} else {
			simulation.on( 'tick', settle );
		}

		return () => {
			window.cancelAnimationFrame( warming );
			canvas.style.opacity = '';
			simulation.stop();
		};
	}, [ nodes, edges, centerId, reduceMotion ] );

	// A new `focusKey` brings the focused document to the middle. Without one,
	// as after a click, it takes the focus where it is. A map that starts with
	// no document in focus has nothing to bring over yet.
	const centeredKeyRef = useRef( focusId ? null : focusKey );
	useEffect( () => {
		const scene = sceneRef.current;
		scene.focusId = focusId;
		const node = scene.nodes.find( ( item ) => item.id === focusId );
		if ( ! node ) {
			scene.follow = null;
		} else if ( centeredKeyRef.current !== focusKey ) {
			centeredKeyRef.current = focusKey;
			const k = focusZoom( node, scene );
			scene.userMoved = true;
			// The view stays on it while the layout settles.
			scene.follow = node;
			scene.fling = null;
			// A ring spreads out from it once, so the eye finds it.
			scene.pulse = scene.reduceMotion
				? null
				: { node, start: window.performance.now() + ZOOM_MS / 2 };
			if ( scene.size.width ) {
				scene.moveTo( centerOn( node, k, scene.size ) );
			} else {
				scene.transform = { ...scene.transform, k };
			}
			return;
		} else if ( scene.follow?.id !== focusId ) {
			scene.follow = null;
		}
		scene.draw();
	}, [ focusId, focusKey ] );

	// A new `fitKey` brings everything left on the map into view.
	useEffect( () => {
		if ( fitKey ) {
			sceneRef.current.fit();
		}
	}, [ fitKey ] );

	useEffect( () => {
		const scene = sceneRef.current;
		scene.highlight = highlightIds;
		scene.draw();
	}, [ highlightIds ] );

	useEffect( () => {
		const scene = sceneRef.current;
		scene.subtitles = subtitles;
		scene.draw();
	}, [ subtitles ] );

	useEffect( () => {
		const scene = sceneRef.current;
		scene.relationNames = relationNames;
		scene.draw();
	}, [ relationNames ] );

	useEffect( () => {
		const scene = sceneRef.current;
		scene.showIcons = showIcons;
		scene.draw();
	}, [ showIcons ] );

	// The card of the document in focus lists a few of its properties, asked
	// for when it gets there.
	const cardNode = nodes.find( ( node ) => node.id === cardId );
	const { body: properties } = useKeptAnswer(
		showProperties && cardNode?.collection
			? `/cortext/v1/graph/${ cardId }/properties`
			: null
	);
	useEffect( () => {
		const scene = sceneRef.current;
		// A newer answer for the same card doesn't open it again.
		const shown =
			scene.properties?.id === cardId ? scene.properties.shown : 0;
		scene.properties = properties?.length
			? {
					id: cardId,
					shown,
					lines: properties.map( ( line ) => ( {
						label: truncate( line.label, PROPERTY_LABEL_MAX_CHARS ),
						value: truncate( line.value ),
					} ) ),
			  }
			: null;
		scene.draw();
	}, [ cardId, properties ] );

	const zoomFromCenter = ( factor ) => {
		const { size } = sceneRef.current;
		sceneRef.current.zoomBy(
			factor,
			size.width / 2,
			size.height / 2,
			true
		);
	};

	return (
		<div className="cortext-graph-canvas" ref={ wrapperRef }>
			{ /* An application: the map handles its own keys, and the
			   arrows move between documents. */ }
			<canvas
				ref={ canvasRef }
				tabIndex={ 0 }
				// eslint-disable-next-line jsx-a11y/no-interactive-element-to-noninteractive-role
				role="application"
				aria-roledescription={ __( 'graph', 'cortext' ) }
				aria-label={ label }
				aria-describedby={ `${ instanceId }-help` }
			/>
			<VisuallyHidden id={ `${ instanceId }-help` }>
				{ __(
					'Use the arrow keys to move between documents, Enter to open one and Escape to stop.',
					'cortext'
				) }
			</VisuallyHidden>
			{ /* The properties arrive later, in an element of their own so
			   the title isn't read again. */ }
			<VisuallyHidden aria-live="polite">
				<p>{ announcement?.text }</p>
				<p>
					{ properties && announcement?.id === cardId
						? properties
								.map(
									( line ) =>
										`${ line.label }: ${ line.value }`
								)
								.join( '. ' )
						: '' }
				</p>
			</VisuallyHidden>
			{ showControls ? (
				<div className="cortext-graph-canvas__controls">
					<Button
						size="compact"
						icon={ lineSolid }
						label={ __( 'Zoom out', 'cortext' ) }
						onClick={ () => zoomFromCenter( 1 / ZOOM_STEP ) }
					/>
					<Button
						size="compact"
						icon={ plus }
						label={ __( 'Zoom in', 'cortext' ) }
						onClick={ () => zoomFromCenter( ZOOM_STEP ) }
					/>
					<Button
						size="compact"
						icon={ fullscreen }
						label={ __( 'Show everything', 'cortext' ) }
						onClick={ () => sceneRef.current.fit() }
					/>
				</div>
			) : null }
		</div>
	);
}
