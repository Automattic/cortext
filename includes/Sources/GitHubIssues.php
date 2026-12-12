<?php
/**
 * Synced collection source: a GitHub repository's issues and pull requests.
 *
 * Each issue or pull request is a row: its title, number, state, labels,
 * assignees, milestone, author, dates and link are properties, and its body
 * and comments, as GitHub renders them, are the row's content, so searching
 * Cortext finds them.
 *
 * GitHub lists issues and pull requests together, and a new comment
 * updates its issue, so a sync after the first asks for what was updated
 * since the last one and fetches the comments of those. The first sync brings open items and the ones closed in the last 90
 * days, or the whole history when the collection asks for it. Only a sync of
 * the whole history sees everything, so only that one takes out rows GitHub
 * no longer has.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\Markup;
use Cortext\GitHub\Client;
use Cortext\GitHub\Connection;
use Cortext\Html\HtmlToBlocks;
use WP_Error;

final class GitHubIssues implements Source {

	public const TYPE = 'github-issues';

	/** Days of closed items the first sync brings, unless it brings all. */
	public const RECENT_DAYS = 90;

	/** Issues per page. Each one with comments costs a request of its own. */
	private const PER_PAGE = 25;

	/** Comments per page of an issue's comments. */
	private const COMMENTS_PER_PAGE = 100;

	/** Option colors for a row's state. */
	private const STATE_COLORS = array(
		'Open'   => 'green',
		'Draft'  => 'gray',
		'Closed' => 'red',
		'Merged' => 'purple',
	);

	/**
	 * Adds the source to the ones synced collections can sync from.
	 *
	 * @param array<string,Source> $sources Sources by type.
	 */
	public static function register( $sources ): array {
		$sources                 = is_array( $sources ) ? $sources : array();
		$sources[ self::TYPE ] ??= new self();
		return $sources;
	}

	public function name(): string {
		return __( 'GitHub', 'cortext' );
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		$repo = self::repo( (string) ( $config['repo'] ?? '' ) );
		if ( null === $repo ) {
			return new WP_Error( 'cortext_github_repo', __( 'Couldn\'t tell which repository that is. Name it as owner/name, like WordPress/gutenberg.', 'cortext' ), array( 'status' => 400 ) );
		}
		$client = $this->client( $user_id );
		if ( null === $client ) {
			return new WP_Error( 'cortext_github_not_connected', __( 'Couldn\'t reach GitHub: connect it first.', 'cortext' ), array( 'status' => 409 ) );
		}
		$found = $client->get( "/repos/{$repo}" );
		if ( $found instanceof WP_Error ) {
			return $found;
		}

		$kinds = (string) ( $config['kinds'] ?? 'both' );
		return array(
			// GitHub's own spelling of the name.
			'repo'    => (string) ( $found['body']['full_name'] ?? $repo ),
			'kinds'   => in_array( $kinds, array( 'issues', 'pulls', 'both' ), true ) ? $kinds : 'both',
			'history' => 'all' === ( $config['history'] ?? '' ) ? 'all' : 'recent',
		);
	}

	public function can_sync( array $config, int $user_id ): bool {
		return null !== $this->client( $user_id );
	}

	public function label( array $config ): string {
		return (string) ( $config['repo'] ?? '' );
	}

	public function url( array $config ): string {
		$repo = (string) ( $config['repo'] ?? '' );
		$path = 'pulls' === ( $config['kinds'] ?? '' ) ? 'pulls' : 'issues';
		return '' === $repo ? '' : "https://github.com/{$repo}/{$path}";
	}

	public function row_url( array $config, string $id ): string {
		return '';
	}

	public function stale_after(): int {
		return 5 * MINUTE_IN_SECONDS;
	}

	public function schema( array $config ): array {
		$schema = array(
			array(
				'key'  => 'number',
				'name' => __( 'Number', 'cortext' ),
				'type' => 'number',
			),
			array(
				'key'     => 'state',
				'name'    => __( 'State', 'cortext' ),
				'type'    => 'select',
				'options' => self::state_options( $config ),
			),
		);
		if ( 'both' === ( $config['kinds'] ?? 'both' ) ) {
			$schema[] = array(
				'key'     => 'kind',
				'name'    => __( 'Type', 'cortext' ),
				'type'    => 'select',
				'options' => array(
					array(
						'value' => 'issue',
						'label' => __( 'Issue', 'cortext' ),
						'color' => 'green',
					),
					array(
						'value' => 'pull',
						'label' => __( 'Pull request', 'cortext' ),
						'color' => 'blue',
					),
				),
			);
		}
		return array_merge(
			$schema,
			array(
				array(
					'key'  => 'labels',
					'name' => __( 'Labels', 'cortext' ),
					'type' => 'multiselect',
				),
				array(
					'key'  => 'assignees',
					'name' => __( 'Assignees', 'cortext' ),
					'type' => 'multiselect',
				),
				array(
					'key'  => 'milestone',
					'name' => __( 'Milestone', 'cortext' ),
					'type' => 'select',
				),
				array(
					'key'  => 'author',
					'name' => __( 'Author', 'cortext' ),
					'type' => 'text',
				),
				array(
					'key'  => 'created',
					'name' => __( 'Opened', 'cortext' ),
					'type' => 'datetime',
				),
				array(
					'key'  => 'updated',
					'name' => __( 'Updated', 'cortext' ),
					'type' => 'datetime',
				),
				array(
					'key'  => 'closed',
					'name' => __( 'Closed', 'cortext' ),
					'type' => 'datetime',
				),
				array(
					'key'  => 'link',
					'name' => __( 'Link', 'cortext' ),
					'type' => 'url',
				),
			)
		);
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		$client = $this->client( $user_id );
		if ( null === $client ) {
			return new WP_Error( 'cortext_github_not_connected', __( 'Couldn\'t reach GitHub: connect it first.', 'cortext' ), array( 'status' => 409 ) );
		}

		$listings = self::listings( $config, $cursor );
		$page     = $this->list_page( $client, $config, $cursor, $listings );
		if ( $page instanceof WP_Error && 'cortext_github_unauthorized' === $page->get_error_code() ) {
			// GitHub no longer takes the token, so it's forgotten and
			// whoever created the collection is asked to connect again.
			( new Connection( $user_id ) )->delete();
		}
		return $page;
	}

	/**
	 * One page of rows, as `fetch` returns it.
	 *
	 * @param Client  $client   Client.
	 * @param array   $config   Collection settings.
	 * @param array   $cursor   Where the sync is.
	 * @param array[] $listings The sync's listings.
	 * @return array|WP_Error
	 */
	private function list_page( Client $client, array $config, array $cursor, array $listings ): array|WP_Error {
		$step = (int) ( $cursor['step'] ?? 0 );
		$page = isset( $cursor['next'] )
			? $client->get( (string) $cursor['next'] )
			: $client->get( '/repos/' . $config['repo'] . '/issues', $listings[ $step ] );
		if ( $page instanceof WP_Error ) {
			return $page;
		}

		$rows    = array();
		$options = array(
			'labels'    => array(),
			'milestone' => array(),
		);
		foreach ( (array) $page['body'] as $item ) {
			if ( ! is_array( $item ) || ! $this->wanted( $config, $item ) ) {
				continue;
			}
			$comments = array();
			if ( (int) ( $item['comments'] ?? 0 ) > 0 ) {
				$comments = $this->comments( $client, $config, $item );
				if ( $comments instanceof WP_Error ) {
					return $comments;
				}
			}
			$rows[] = $this->row( $config, $item, $comments );
			foreach ( (array) ( $item['labels'] ?? array() ) as $label ) {
				$options['labels'][] = array(
					'value' => (string) ( $label['name'] ?? '' ),
					'color' => self::palette_color( (string) ( $label['color'] ?? '' ) ),
				);
			}
			if ( isset( $item['milestone']['title'] ) ) {
				$options['milestone'][] = array( 'value' => (string) $item['milestone']['title'] );
			}
		}

		$next = null;
		if ( null !== $page['next'] ) {
			$next = array_merge(
				$cursor,
				array(
					'step' => $step,
					'next' => $page['next'],
				)
			);
		} elseif ( $step + 1 < count( $listings ) ) {
			$next = array_merge( $cursor, array( 'step' => $step + 1 ) );
			unset( $next['next'] );
		}

		return array(
			'rows'     => $rows,
			'options'  => $options,
			'cursor'   => $next,
			// Only a listing of the whole history sees every item.
			'complete' => ! empty( $cursor['full'] ) && 'all' === ( $config['history'] ?? '' ),
		);
	}

	/**
	 * The listings a sync goes through, in order, as query arguments: what
	 * changed since the last sync, or for a first one, everything or the
	 * open items and then the recently closed ones.
	 *
	 * @param array $config Collection settings.
	 * @param array $cursor Where the sync is.
	 * @return array[]
	 */
	private static function listings( array $config, array $cursor ): array {
		$base = array(
			// By creation, so an item updated while the listing pages
			// through stays where it was instead of moving past the
			// page being read.
			'sort'      => 'created',
			'direction' => 'asc',
			'per_page'  => self::PER_PAGE,
		);
		if ( empty( $cursor['full'] ) ) {
			return array(
				$base + array(
					'state' => 'all',
					'since' => (string) ( $cursor['since'] ?? '' ),
				),
			);
		}
		if ( 'all' === ( $config['history'] ?? '' ) ) {
			return array( $base + array( 'state' => 'all' ) );
		}
		return array(
			$base + array( 'state' => 'open' ),
			$base + array(
				'state' => 'closed',
				'since' => gmdate( 'Y-m-d\TH:i:s\Z', time() - self::RECENT_DAYS * DAY_IN_SECONDS ),
			),
		);
	}

	/**
	 * Whether the collection syncs this kind of item.
	 *
	 * @param array $config Collection settings.
	 * @param array $item   GitHub issue.
	 */
	private function wanted( array $config, array $item ): bool {
		$is_pull = isset( $item['pull_request'] );
		return match ( $config['kinds'] ?? 'both' ) {
			'issues' => ! $is_pull,
			'pulls'  => $is_pull,
			default  => true,
		};
	}

	/**
	 * Every comment on an issue, oldest first.
	 *
	 * @param Client $client Client.
	 * @param array  $config Collection settings.
	 * @param array  $item   GitHub issue.
	 * @return array[]|WP_Error
	 */
	private function comments( Client $client, array $config, array $item ): array|WP_Error {
		$comments = array();
		$page     = $client->get( '/repos/' . $config['repo'] . '/issues/' . (int) $item['number'] . '/comments', array( 'per_page' => self::COMMENTS_PER_PAGE ) );
		while ( true ) {
			if ( $page instanceof WP_Error ) {
				return $page;
			}
			$comments = array_merge( $comments, array_filter( (array) $page['body'], 'is_array' ) );
			if ( null === $page['next'] ) {
				return $comments;
			}
			$page = $client->get( $page['next'] );
		}
	}

	/**
	 * A row from an issue and its comments.
	 *
	 * @param array   $config   Collection settings.
	 * @param array   $item     GitHub issue.
	 * @param array[] $comments Its comments.
	 */
	private function row( array $config, array $item, array $comments ): array {
		$is_pull = isset( $item['pull_request'] );
		$values  = array(
			'number'    => (int) $item['number'],
			'state'     => self::state( $item ),
			'labels'    => array_values( array_filter( array_map( static fn( $label ) => (string) ( $label['name'] ?? '' ), (array) ( $item['labels'] ?? array() ) ) ) ),
			'assignees' => array_values( array_filter( array_map( static fn( $user ) => (string) ( $user['login'] ?? '' ), (array) ( $item['assignees'] ?? array() ) ) ) ),
			'milestone' => (string) ( $item['milestone']['title'] ?? '' ),
			'author'    => (string) ( $item['user']['login'] ?? '' ),
			'created'   => (string) ( $item['created_at'] ?? '' ),
			'updated'   => (string) ( $item['updated_at'] ?? '' ),
			'closed'    => (string) ( $item['closed_at'] ?? '' ),
			'link'      => (string) ( $item['html_url'] ?? '' ),
		);
		if ( 'both' === ( $config['kinds'] ?? 'both' ) ) {
			$values['kind'] = $is_pull ? 'pull' : 'issue';
		}

		return array(
			'id'          => (string) $item['id'],
			'title'       => (string) ( $item['title'] ?? '' ),
			'values'      => $values,
			'edited_time' => (string) ( $item['updated_at'] ?? '' ),
			'content'     => self::content( (string) ( $item['body_html'] ?? '' ), $comments ),
		);
	}

	/**
	 * A row's content: the body, then each comment in a group headed by
	 * who wrote it and when.
	 *
	 * @param string  $body_html Body as GitHub renders it.
	 * @param array[] $comments  Comments, oldest first.
	 */
	public static function content( string $body_html, array $comments ): string {
		$converter = new HtmlToBlocks();
		$markup    = $converter->convert( $body_html );
		if ( array() === $comments ) {
			return $markup;
		}

		$blocks = array( Markup::block( 'core/separator', array(), '<hr class="wp-block-separator has-alpha-channel-opacity"/>' ) );
		foreach ( $comments as $comment ) {
			$when   = strtotime( (string) ( $comment['created_at'] ?? '' ) );
			$header = sprintf(
				/* translators: 1: GitHub login, 2: when the comment was written. */
				__( '%1$s on %2$s', 'cortext' ),
				'<strong>' . esc_html( (string) ( $comment['user']['login'] ?? '' ) ) . '</strong>',
				esc_html( false === $when ? '' : wp_date( (string) get_option( 'date_format' ), $when ) )
			);
			$inner    = array_merge(
				array( Markup::block( 'core/paragraph', array(), '<p>' . $header . '</p>' ) ),
				array_values( array_filter( parse_blocks( $converter->convert( (string) ( $comment['body_html'] ?? '' ) ) ), static fn( $block ) => null !== $block['blockName'] ) )
			);
			$blocks[] = Markup::block( 'core/group', array( 'layout' => array( 'type' => 'constrained' ) ), '<div class="wp-block-group">', '</div>', $inner );
		}
		return $markup . ( '' === $markup ? '' : "\n\n" ) . serialize_blocks( $blocks );
	}

	/**
	 * Open, Draft, Closed or Merged.
	 *
	 * @param array $item GitHub issue.
	 */
	private static function state( array $item ): string {
		if ( 'closed' === ( $item['state'] ?? '' ) ) {
			return empty( $item['pull_request']['merged_at'] ) ? 'Closed' : 'Merged';
		}
		return empty( $item['draft'] ) ? 'Open' : 'Draft';
	}

	/**
	 * The states a collection's items can be in.
	 *
	 * @param array $config Collection settings.
	 * @return array[]
	 */
	private static function state_options( array $config ): array {
		$states = 'issues' === ( $config['kinds'] ?? 'both' ) ? array( 'Open', 'Closed' ) : array_keys( self::STATE_COLORS );
		return array_map(
			static fn( string $state ): array => array(
				'value' => $state,
				'label' => self::state_label( $state ),
				'color' => self::STATE_COLORS[ $state ],
			),
			$states
		);
	}

	/**
	 * A state's name in the site's language.
	 *
	 * @param string $state Open, Draft, Closed or Merged.
	 */
	private static function state_label( string $state ): string {
		return match ( $state ) {
			'Open'   => __( 'Open', 'cortext' ),
			'Draft'  => __( 'Draft', 'cortext' ),
			'Closed' => __( 'Closed', 'cortext' ),
			default  => __( 'Merged', 'cortext' ),
		};
	}

	/**
	 * The option color closest to a GitHub label's color.
	 *
	 * @param string $hex Six hex digits, without `#`.
	 */
	public static function palette_color( string $hex ): string {
		if ( ! preg_match( '/^[0-9a-f]{6}$/i', $hex ) ) {
			return 'default';
		}
		list( $r, $g, $b ) = array_map( static fn( string $pair ): float => hexdec( $pair ) / 255, str_split( $hex, 2 ) );
		$max               = max( $r, $g, $b );
		$min               = min( $r, $g, $b );
		$lightness         = ( $max + $min ) / 2;
		$delta             = $max - $min;
		if ( $delta < 0.12 ) {
			return $lightness > 0.85 ? 'default' : 'gray';
		}
		$hue = match ( $max ) {
			$r      => 60 * fmod( ( $g - $b ) / $delta + 6, 6 ),
			$g      => 60 * ( ( $b - $r ) / $delta + 2 ),
			default => 60 * ( ( $r - $g ) / $delta + 4 ),
		};
		return match ( true ) {
			$hue < 15 || $hue >= 345 => 'red',
			$hue < 45                => $lightness < 0.4 ? 'brown' : 'orange',
			$hue < 70                => 'yellow',
			$hue < 180               => 'green',
			$hue < 240               => 'blue',
			$hue < 290               => 'purple',
			default                  => 'pink',
		};
	}

	/**
	 * `owner/name` from what someone typed or pasted, or null.
	 *
	 * @param string $text A repository name or its GitHub address.
	 */
	public static function repo( string $text ): ?string {
		$text = trim( preg_replace( '#^(https?://)?(www\.)?github\.com/#i', '', trim( $text ) ) );
		if ( preg_match( '#^([A-Za-z0-9-]+)/([A-Za-z0-9._-]+?)(?:\.git)?(?:/.*)?$#', $text, $match ) ) {
			return $match[1] . '/' . $match[2];
		}
		return null;
	}

	private function client( int $user_id ): ?Client {
		$token = ( new Connection( $user_id ) )->token();
		return null === $token ? null : new Client( $token );
	}
}
