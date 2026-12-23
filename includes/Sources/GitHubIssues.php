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
 * since the last one and fetches the comments of those. The first sync brings
 * open items and the ones closed in the last 90 days, or the whole history
 * when the collection asks for it. It reads the repository's comments first,
 * a hundred at a time, unless there are too many to keep around.
 *
 * Labels that share a prefix, like `priority: high` and `priority: low`,
 * also fill in a property of their own, so a board can group by it.
 *
 * Public repositories sync without an account. Private ones sync with the
 * token of whoever created the collection.
 *
Only a sync of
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

	/** Issues per page when their comments are already here. */
	private const PER_PAGE_WITH_COMMENTS = 100;

	/** Comments per page. */
	private const COMMENTS_PER_PAGE = 100;

	/** Pages of a repository's comments worth reading ahead of its issues. */
	private const MAX_COMMENT_PAGES = 10;

	/** Label prefixes an issue has one label of, so a board can group by them. */
	private const SINGLE_LABEL_GROUPS = array( 'priority', 'status', 'severity', 'size', 'effort' );

	/** Values of those that have an order GitHub doesn't know, in order. */
	private const RANKED_LABELS = array( 'critical', 'urgent', 'highest', 'high', 'medium', 'normal', 'low', 'lowest' );

	/** Comments by people a conversation shows before its middle folds. */
	private const MAX_OPEN_COMMENTS = 10;

	/** Comments by people that stay open at the start of a folded one. */
	private const OPEN_AT_START = 3;

	/** Comments by people that stay open at its end. */
	private const OPEN_AT_END = 5;

	/** How GitHub ends the name of an app that comments. */
	private const BOT_SUFFIX = '[bot]';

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
		$client = self::client( $user_id );
		$found  = $client->get( "/repos/{$repo}" );
		if ( $found instanceof WP_Error ) {
			return $found;
		}

		$kinds  = (string) ( $config['kinds'] ?? 'both' );
		$labels = $client->get( "/repos/{$repo}/labels", array( 'per_page' => 100 ) );
		return array(
			// GitHub's own spelling of the name.
			'repo'    => (string) ( $found['body']['full_name'] ?? $repo ),
			'kinds'   => in_array( $kinds, array( 'issues', 'pulls', 'both' ), true ) ? $kinds : 'both',
			'history' => 'all' === ( $config['history'] ?? '' ) ? 'all' : 'recent',
			'private' => ! empty( $found['body']['private'] ),
			// Without them, labels only show in the Labels property.
			'groups'  => $labels instanceof WP_Error ? array() : self::label_groups( (array) $labels['body'] ),
		);
	}

	public function can_sync( array $config, int $user_id ): bool {
		return ! self::needs_account( $config ) || null !== ( new Connection( $user_id ) )->token();
	}

	public function label( array $config ): string {
		return (string) ( $config['repo'] ?? '' );
	}

	public function url( array $config ): string {
		$repo = (string) ( $config['repo'] ?? '' );
		$path = 'pulls' === ( $config['kinds'] ?? '' ) ? 'pulls' : 'issues';
		return '' === $repo ? '' : "https://github.com/{$repo}/{$path}";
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
			self::label_group_properties( $config ),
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
				array(
					'key'           => 'parent',
					'name'          => __( 'Parent issue', 'cortext' ),
					'type'          => 'parent',
					'children_name' => __( 'Sub-issues', 'cortext' ),
				),
			)
		);
	}

	public function views( array $config ): array {
		$kinds       = $config['kinds'] ?? 'both';
		$only        = static fn( string $kind ): array => 'both' === $kinds ? array( array( 'kind', 'isAny', array( $kind ) ) ) : array();
		$open_issues = array_merge( $only( 'issue' ), array( array( 'state', 'isAny', array( 'Open' ) ) ) );
		$groups      = array_map( array( self::class, 'label_group_key' ), array_keys( $config['groups'] ?? array() ) );
		$single      = array_values( array_intersect( array_map( array( self::class, 'label_group_key' ), self::SINGLE_LABEL_GROUPS ), $groups ) );
		$views       = array();
		if ( 'pulls' !== $kinds ) {
			$views[] = array(
				'title'   => __( 'Open issues', 'cortext' ),
				'type'    => 'table',
				'fields'  => array_merge( array( 'number' ), array() === $groups ? array( 'labels', 'milestone' ) : $groups, array( 'assignees', 'updated' ) ),
				'filters' => $open_issues,
				'sort'    => array( 'updated', 'desc' ),
			);
			$views[] = array(
				'title'   => __( 'Board', 'cortext' ),
				'type'    => 'board',
				'group'   => $single[0] ?? 'milestone',
				'fields'  => array_merge( array( 'number' ), array() === $groups ? array( 'labels' ) : array_values( array_diff( $groups, $single ) ), array( 'assignees' ) ),
				'filters' => $open_issues,
				'sort'    => array( 'updated', 'desc' ),
			);
		}
		if ( 'issues' !== $kinds ) {
			$views[] = array(
				'title'   => __( 'Pull requests', 'cortext' ),
				'type'    => 'board',
				'group'   => 'state',
				'fields'  => array( 'number', 'labels', 'author' ),
				'filters' => $only( 'pull' ),
				'sort'    => array( 'updated', 'desc' ),
			);
		}
		$views[] = array(
			'title'  => __( 'Everything', 'cortext' ),
			'type'   => 'table',
			'fields' => array_merge( array( 'number', 'state' ), 'both' === $kinds ? array( 'kind' ) : array(), array( 'labels', 'milestone', 'assignees', 'author', 'updated' ) ),
			'sort'   => array( 'updated', 'desc' ),
		);
		return $views;
	}

	/**
	 * Labels by the prefix they share, for the prefixes more than one label
	 * has, as `{ value, color }` options.
	 *
	 * @param array[] $labels The repository's labels.
	 * @return array<string,array[]>
	 */
	public static function label_groups( array $labels ): array {
		$groups = array();
		foreach ( $labels as $label ) {
			$parts = self::label_parts( (string) ( $label['name'] ?? '' ) );
			if ( null !== $parts ) {
				$groups[ $parts[0] ][] = array(
					'value' => $parts[1],
					'color' => self::palette_color( (string) ( $label['color'] ?? '' ) ),
				);
			}
		}
		$rank = static function ( array $option ): int {
			$found = array_search( strtolower( $option['value'] ), self::RANKED_LABELS, true );
			return false === $found ? count( self::RANKED_LABELS ) : $found;
		};
		foreach ( $groups as &$options ) {
			usort( $options, static fn( array $a, array $b ): int => $rank( $a ) <=> $rank( $b ) );
		}
		return array_filter( $groups, static fn( array $options ): bool => count( $options ) > 1 );
	}

	/**
	 * A label's prefix, in lowercase, and the rest, or null without one.
	 *
	 * @param string $name Label name, like `priority: high`.
	 * @return array{0:string,1:string}|null
	 */
	private static function label_parts( string $name ): ?array {
		return preg_match( '#^([\w -]{2,30}?)\s*[:/]\s*(\S.*)$#u', $name, $match ) ? array( strtolower( $match[1] ), $match[2] ) : null;
	}

	private static function label_group_key( string $prefix ): string {
		return 'label:' . $prefix;
	}

	/**
	 * The properties filled in by labels that share a prefix.
	 *
	 * @param array $config Collection settings.
	 * @return array[]
	 */
	private static function label_group_properties( array $config ): array {
		$properties = array();
		foreach ( $config['groups'] ?? array() as $prefix => $options ) {
			$name = ucfirst( $prefix );
			if ( in_array( $prefix, array( 'type', 'state' ), true ) ) {
				/* translators: %s: what a group of labels is about, like "Type". */
				$name = sprintf( __( '%s label', 'cortext' ), $name );
			}
			$properties[] = array(
				'key'     => self::label_group_key( $prefix ),
				'name'    => $name,
				'type'    => in_array( $prefix, self::SINGLE_LABEL_GROUPS, true ) ? 'select' : 'multiselect',
				'options' => $options,
			);
		}
		return $properties;
	}

	public function row_key( string $url ): ?string {
		// GitHub sends an issue's address to its pull request and back, so
		// both name the same row.
		return preg_match( '#^https?://(?:www\.)?(?:github\.com|api\.github\.com/repos)/([\w-]+/[\w.-]+)/(?:issues|pull)/(\d+)/?$#i', $url, $match )
			? 'github:' . strtolower( $match[1] ) . '#' . $match[2]
			: null;
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		$page = $this->next_page( self::client( $user_id ), $config, $cursor );
		if ( $page instanceof WP_Error && 'cortext_github_unauthorized' === $page->get_error_code() ) {
			// GitHub no longer takes the token, so it's forgotten. A public
			// repository goes on without one; for a private one, whoever
			// created the collection is asked to connect again.
			( new Connection( $user_id ) )->delete();
			if ( ! self::needs_account( $config ) ) {
				return $this->next_page( self::client( $user_id ), $config, $cursor );
			}
		}
		return $page;
	}

	/**
	 * The next page of a sync: the repository's comments first when it lists
	 * everything, then its issues.
	 *
	 * @param Client $client Client.
	 * @param array  $config Collection settings.
	 * @param array  $cursor Where the sync is.
	 * @return array|WP_Error
	 */
	private function next_page( Client $client, array $config, array $cursor ): array|WP_Error {
		if ( ! empty( $cursor['full'] ) && ! isset( $cursor['comments'] ) ) {
			return $this->comments_page( $client, $config, $cursor );
		}
		return $this->list_page( $client, $config, $cursor, self::listings( $config, $cursor ) );
	}

	/**
	 * Reads a page of the repository's comments and puts it aside for the
	 * issues that come next. A repository with too many leaves none aside,
	 * and each issue asks for its own.
	 *
	 * @param Client $client Client.
	 * @param array  $config Collection settings.
	 * @param array  $cursor Where the sync is.
	 * @return array|WP_Error A page without rows.
	 */
	private function comments_page( Client $client, array $config, array $cursor ): array|WP_Error {
		$page = isset( $cursor['comments_next'] )
			? $client->get( (string) $cursor['comments_next'] )
			: $client->get( '/repos/' . $config['repo'] . '/issues/comments', array( 'per_page' => self::COMMENTS_PER_PAGE ) );
		if ( $page instanceof WP_Error ) {
			return $page;
		}

		$aside = (string) ( $cursor['aside'] ?? 'cortext_github_comments_' . wp_generate_uuid4() );
		$next  = array(
			'since' => $cursor['since'] ?? '',
			'full'  => true,
		);
		if ( $page['last'] > self::MAX_COMMENT_PAGES ) {
			$next['comments'] = '';
		} else {
			$comments = get_transient( $aside );
			$comments = is_array( $comments ) ? $comments : array();
			foreach ( (array) $page['body'] as $comment ) {
				$number                = (int) basename( (string) ( $comment['issue_url'] ?? '' ) );
				$comments[ $number ][] = self::comment( (array) $comment );
			}
			set_transient( $aside, $comments, DAY_IN_SECONDS );
			if ( null === $page['next'] ) {
				$next['comments'] = $aside;
			} else {
				$next['aside']         = $aside;
				$next['comments_next'] = $page['next'];
			}
		}

		return array(
			'rows'     => array(),
			'cursor'   => $next,
			'complete' => false,
		);
	}

	/**
	 * What a row's content uses of a comment.
	 *
	 * @param array $comment GitHub comment.
	 */
	private static function comment( array $comment ): array {
		return array(
			'user'       => array(
				'login'      => (string) ( $comment['user']['login'] ?? '' ),
				'avatar_url' => (string) ( $comment['user']['avatar_url'] ?? '' ),
			),
			'created_at' => (string) ( $comment['created_at'] ?? '' ),
			'body_html'  => (string) ( $comment['body_html'] ?? '' ),
		);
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

		$aside   = empty( $cursor['comments'] ) ? null : get_transient( (string) $cursor['comments'] );
		$aside   = is_array( $aside ) ? $aside : array();
		$rows    = array();
		$options = array(
			'labels'    => array(),
			'milestone' => array(),
		);
		foreach ( (array) $page['body'] as $item ) {
			if ( ! is_array( $item ) || ! $this->wanted( $config, $item ) ) {
				continue;
			}
			$comments = $aside[ (int) $item['number'] ] ?? array();
			// Also when one was written since they were put aside.
			if ( count( $comments ) !== (int) ( $item['comments'] ?? 0 ) ) {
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
		if ( null === $next && ! empty( $cursor['comments'] ) ) {
			delete_transient( (string) $cursor['comments'] );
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
			'per_page'  => empty( $cursor['comments'] ) ? self::PER_PAGE : self::PER_PAGE_WITH_COMMENTS,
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
		$parts = array_filter( array_map( array( self::class, 'label_parts' ), $values['labels'] ) );
		foreach ( array_keys( $config['groups'] ?? array() ) as $prefix ) {
			$named = array_column( array_filter( $parts, static fn( array $part ): bool => $part[0] === $prefix ), 1 );

			$values[ self::label_group_key( $prefix ) ] = in_array( $prefix, self::SINGLE_LABEL_GROUPS, true ) ? (string) ( $named[0] ?? '' ) : $named;
		}

		return array(
			'id'          => (string) $item['id'],
			'title'       => (string) ( $item['title'] ?? '' ),
			'values'      => $values,
			'edited_time' => (string) ( $item['updated_at'] ?? '' ),
			'content'     => self::content( (string) ( $item['body_html'] ?? '' ), $comments, (string) ( $item['html_url'] ?? '' ) ),
			'url'         => (string) ( $item['html_url'] ?? '' ),
			'parent'      => (string) ( $item['parent_issue_url'] ?? '' ),
		);
	}

	/**
	 * A row's content: the body, then its comments as cards. The cards are
	 * core blocks with classes, so their text is part of the document like
	 * any other, folded ones included.
	 *
	 * @param string  $body_html Body as GitHub renders it.
	 * @param array[] $comments  Comments, oldest first.
	 * @param string  $url       The item's address on GitHub.
	 */
	public static function content( string $body_html, array $comments, string $url = '' ): string {
		$markup = ( new HtmlToBlocks() )->convert( self::lasting_files( $body_html ) );
		if ( array() === $comments ) {
			return $markup;
		}

		$title = Markup::block(
			'core/group',
			array( 'className' => 'cortext-comments__header' ),
			'<div class="wp-block-group cortext-comments__header">',
			'</div>',
			array(
				Markup::block(
					'core/heading',
					array( 'className' => 'cortext-comments__title' ),
					'<h2 class="wp-block-heading cortext-comments__title">' . esc_html(
						/* translators: %d: number of comments. */
						sprintf( _n( '%d comment', '%d comments', count( $comments ), 'cortext' ), count( $comments ) )
					) . '</h2>'
				),
				self::paragraph( 'cortext-comments__origin', esc_html__( 'From GitHub, read only', 'cortext' ) ),
			)
		);
		$blocks = array_merge( array( $title ), self::fold_middle( $comments ) );
		if ( '' !== $url ) {
			$blocks[] = self::paragraph(
				'cortext-comments__reply',
				'<a href="' . esc_url( $url . '#issuecomment-new' ) . '" target="_blank" rel="noreferrer noopener">' . esc_html__( 'Reply on GitHub', 'cortext' ) . '</a>'
			);
		}

		return $markup . ( '' === $markup ? '' : "\n\n" ) . serialize_block(
			Markup::block(
				'core/group',
				array(
					'tagName'   => 'section',
					'className' => 'cortext-comments',
				),
				'<section class="wp-block-group cortext-comments">',
				'</section>',
				$blocks
			)
		);
	}

	/**
	 * Cards for a conversation. One where people wrote more than
	 * `MAX_OPEN_COMMENTS` shows how it starts and ends, and folds the rest.
	 *
	 * @param array[] $comments Comments, oldest first.
	 * @return array[] Parsed blocks.
	 */
	private static function fold_middle( array $comments ): array {
		$people = array_keys( array_filter( $comments, static fn( array $comment ): bool => ! self::is_bot( $comment ) ) );
		if ( count( $people ) <= self::MAX_OPEN_COMMENTS ) {
			return self::cards( $comments );
		}

		$start  = $people[ self::OPEN_AT_START - 1 ] + 1;
		$end    = $people[ count( $people ) - self::OPEN_AT_END ];
		$middle = array_slice( $comments, $start, $end - $start );
		return array_merge(
			self::cards( array_slice( $comments, 0, $start ) ),
			array(
				self::fold(
					/* translators: %d: number of comments. */
					sprintf( _n( 'Show %d more comment', 'Show %d more comments', count( $middle ), 'cortext' ), count( $middle ) ),
					self::cards( $middle )
				),
			),
			self::cards( array_slice( $comments, $end ) )
		);
	}

	/**
	 * A card per comment. Comments a bot left one after another fold
	 * together.
	 *
	 * @param array[] $comments Comments, oldest first.
	 * @return array[] Parsed blocks.
	 */
	private static function cards( array $comments ): array {
		$blocks = array();
		$count  = count( $comments );
		for ( $index = 0; $index < $count; $index++ ) {
			$comment = $comments[ $index ];
			if ( ! self::is_bot( $comment ) ) {
				$blocks[] = self::card( $comment );
				continue;
			}
			$login = $comment['user']['login'];
			$cards = array( self::card( $comment ) );
			while ( ( $comments[ $index + 1 ]['user']['login'] ?? null ) === $login ) {
				$cards[] = self::card( $comments[ ++$index ] );
			}
			$blocks[] = self::fold(
				sprintf(
					/* translators: 1: number of comments, 2: name of the bot that wrote them. */
					_n( '%1$d comment from %2$s', '%1$d comments from %2$s', count( $cards ), 'cortext' ),
					count( $cards ),
					substr( $login, 0, -strlen( self::BOT_SUFFIX ) )
				),
				$cards
			);
		}
		return $blocks;
	}

	/**
	 * A comment's card: who wrote it and when, then what it says. The
	 * writer's initials sit under their picture and show when it doesn't
	 * load. Both are attributes, so they stay out of the text.
	 *
	 * @param array $comment Comment.
	 */
	private static function card( array $comment ): array {
		$login  = (string) ( $comment['user']['login'] ?? '' );
		$avatar = strtok( (string) ( $comment['user']['avatar_url'] ?? '' ), '?' );
		$date   = (string) ( $comment['created_at'] ?? '' );
		$when   = strtotime( $date );
		$header = sprintf(
			'<span class="cortext-comment__avatar" data-initials="%1$s"%2$s></span> <strong>%3$s</strong>%4$s',
			esc_attr( strtoupper( substr( $login, 0, 2 ) ) ),
			// Without the version GitHub adds, so a new picture shows
			// without writing the document again.
			false === $avatar ? '' : ' style="background-image:url(' . esc_url( $avatar . '?s=48' ) . ')"',
			esc_html( $login ),
			false === $when ? '' : ' <time datetime="' . esc_attr( $date ) . '">' . esc_html( wp_date( (string) get_option( 'date_format' ), $when ) ) . '</time>'
		);
		$body = parse_blocks( ( new HtmlToBlocks() )->convert( self::lasting_files( (string) ( $comment['body_html'] ?? '' ) ) ) );

		return Markup::block(
			'core/group',
			array(
				'tagName'   => 'article',
				'className' => 'cortext-comment',
			),
			'<article class="wp-block-group cortext-comment">',
			'</article>',
			array_merge(
				array( self::paragraph( 'cortext-comment__header', $header ) ),
				array_values( array_filter( $body, static fn( $block ) => null !== $block['blockName'] ) )
			)
		);
	}

	/**
	 * Cards folded behind a line that opens them.
	 *
	 * @param string  $label What's inside.
	 * @param array[] $cards Parsed blocks.
	 */
	private static function fold( string $label, array $cards ): array {
		return Markup::block(
			'core/details',
			array( 'className' => 'cortext-comments__fold' ),
			'<details class="wp-block-details cortext-comments__fold"><summary>' . esc_html( $label ) . '</summary>',
			'</details>',
			$cards
		);
	}

	/**
	 * A paragraph with a class.
	 *
	 * @param string $class_name Class.
	 * @param string $html       What it says, escaped.
	 */
	private static function paragraph( string $class_name, string $html ): array {
		return Markup::block( 'core/paragraph', array( 'className' => $class_name ), '<p class="' . $class_name . '">' . $html . '</p>' );
	}

	/**
	 * Whether an app wrote a comment. GitHub ends their names in `[bot]`.
	 *
	 * @param array $comment Comment.
	 */
	private static function is_bot( array $comment ): bool {
		return str_ends_with( (string) ( $comment['user']['login'] ?? '' ), self::BOT_SUFFIX );
	}

	/**
	 * Gives attached images and videos the address their author got from
	 * GitHub. The API signs a new one on every request, which stops working
	 * after five minutes; this one doesn't change, and sends whoever may see
	 * the file to a fresh one.
	 *
	 * @param string $html HTML from the API.
	 */
	public static function lasting_files( string $html ): string {
		return (string) preg_replace(
			'#https://private-user-images\.githubusercontent\.com/\d+/\d+-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})[^"\'\s<>]*#i',
			'https://github.com/user-attachments/assets/$1',
			$html
		);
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

	public function is_private( array $config ): bool {
		return self::needs_account( $config );
	}

	/**
	 * Whether the repository only syncs with its creator's token.
	 *
	 * @param array $config Collection settings.
	 */
	private static function needs_account( array $config ): bool {
		return false !== ( $config['private'] ?? true );
	}

	/**
	 * A client with the user's token, or one that only reads what's public.
	 *
	 * @param int $user_id User who created the collection.
	 */
	private static function client( int $user_id ): Client {
		return new Client( ( new Connection( $user_id ) )->token() );
	}
}
