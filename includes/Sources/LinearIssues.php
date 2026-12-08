<?php
/**
 * Synced collection source: a Linear team's issues.
 *
 * Each issue is a row: its title, ID, status, priority, assignee, labels,
 * project, estimate, dates and link are properties, and its description and
 * comments, written in Markdown, are the row's content, so searching
 * Cortext finds them.
 *
 * A sync after the first asks for the issues updated since the last one.
 * A sync with nothing to go from lists every issue the team has, so only
 * that one takes out rows for issues deleted or archived in Linear.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\Linear\Client;
use Cortext\Linear\Connection;
use Cortext\OptionPalette;
use League\CommonMark\GithubFlavoredMarkdownConverter;
use WP_Error;

final class LinearIssues implements Source {

	public const TYPE = 'linear-issues';

	/** Issues per page. */
	private const PER_PAGE = 50;

	/** Comments per page of an issue's comments. */
	private const COMMENTS_PER_PAGE = 50;

	/** Labels read per issue. */
	private const LABELS_PER_ISSUE = 20;

	/** Workflow state types, in the order Linear shows them. */
	private const STATE_TYPES = array( 'triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled' );

	/** Option colors for priorities, by Linear's number for them. */
	private const PRIORITY_COLORS = array(
		'0' => 'gray',
		'1' => 'red',
		'2' => 'orange',
		'3' => 'yellow',
		'4' => 'blue',
	);

	/** What a page of comments brings. */
	private const COMMENT_FIELDS = 'nodes { body createdAt user { displayName } } pageInfo { hasNextPage endCursor }';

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
		return __( 'Linear', 'cortext' );
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		$team_id = trim( (string) ( $config['team'] ?? '' ) );
		if ( '' === $team_id ) {
			return new WP_Error( 'cortext_linear_team', __( 'Couldn\'t tell which team that is. Pick one from the list.', 'cortext' ), array( 'status' => 400 ) );
		}
		$client = $this->client( $user_id );
		if ( null === $client ) {
			return self::not_connected();
		}
		$data = $client->query(
			'query Team($id: String!) { team(id: $id) { id key name organization { urlKey } states(first: 100) { nodes { name color type position } } } }',
			array( 'id' => $team_id )
		);
		if ( $data instanceof WP_Error ) {
			return $data;
		}
		$team = $data['team'] ?? null;
		if ( ! is_array( $team ) ) {
			return new WP_Error( 'cortext_linear_team', __( 'Couldn\'t find that team in Linear, or the key can\'t read it.', 'cortext' ), array( 'status' => 404 ) );
		}

		$states = array_filter( (array) ( $team['states']['nodes'] ?? array() ), 'is_array' );
		usort(
			$states,
			static fn( array $a, array $b ): int => array( (int) array_search( $a['type'] ?? '', self::STATE_TYPES, true ), (float) ( $a['position'] ?? 0 ) )
				<=> array( (int) array_search( $b['type'] ?? '', self::STATE_TYPES, true ), (float) ( $b['position'] ?? 0 ) )
		);
		return array(
			'team'      => (string) $team['id'],
			'team_key'  => (string) ( $team['key'] ?? '' ),
			'team_name' => (string) ( $team['name'] ?? '' ),
			'workspace' => (string) ( $team['organization']['urlKey'] ?? '' ),
			'states'    => array_map(
				static fn( array $state ): array => array(
					'name'  => (string) ( $state['name'] ?? '' ),
					'color' => (string) ( $state['color'] ?? '' ),
				),
				$states
			),
		);
	}

	public function can_sync( array $config, int $user_id ): bool {
		return null !== $this->client( $user_id );
	}

	public function label( array $config ): string {
		return (string) ( $config['team_name'] ?? '' );
	}

	public function url( array $config ): string {
		$workspace = (string) ( $config['workspace'] ?? '' );
		$key       = (string) ( $config['team_key'] ?? '' );
		return '' === $workspace || '' === $key ? '' : 'https://linear.app/' . rawurlencode( $workspace ) . '/team/' . rawurlencode( $key ) . '/all';
	}

	public function row_url( array $config, string $id ): string {
		return '';
	}

	public function stale_after(): int {
		return 5 * MINUTE_IN_SECONDS;
	}

	public function schema( array $config ): array {
		return array(
			array(
				'key'  => 'identifier',
				'name' => __( 'ID', 'cortext' ),
				'type' => 'text',
			),
			array(
				'key'     => 'status',
				'name'    => __( 'Status', 'cortext' ),
				'type'    => 'select',
				'options' => array_map( static fn( array $state ): array => self::status_option( $state ), array_filter( (array) ( $config['states'] ?? array() ), 'is_array' ) ),
			),
			array(
				'key'     => 'priority',
				'name'    => __( 'Priority', 'cortext' ),
				'type'    => 'select',
				'options' => array_map(
					static fn( string $priority ): array => array(
						'value' => $priority,
						'label' => self::priority_label( $priority ),
						'color' => self::PRIORITY_COLORS[ $priority ],
					),
					array_map( 'strval', array_keys( self::PRIORITY_COLORS ) )
				),
			),
			array(
				'key'  => 'assignee',
				'name' => __( 'Assignee', 'cortext' ),
				'type' => 'text',
			),
			array(
				'key'  => 'labels',
				'name' => __( 'Labels', 'cortext' ),
				'type' => 'multiselect',
			),
			array(
				'key'  => 'project',
				'name' => __( 'Project', 'cortext' ),
				'type' => 'select',
			),
			array(
				'key'  => 'estimate',
				'name' => __( 'Estimate', 'cortext' ),
				'type' => 'number',
			),
			array(
				'key'  => 'due',
				'name' => __( 'Due date', 'cortext' ),
				'type' => 'date',
			),
			array(
				'key'  => 'created',
				'name' => __( 'Created', 'cortext' ),
				'type' => 'datetime',
			),
			array(
				'key'  => 'updated',
				'name' => __( 'Updated', 'cortext' ),
				'type' => 'datetime',
			),
			array(
				'key'  => 'completed',
				'name' => __( 'Completed', 'cortext' ),
				'type' => 'datetime',
			),
			array(
				'key'  => 'link',
				'name' => __( 'Link', 'cortext' ),
				'type' => 'url',
			),
		);
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		$client = $this->client( $user_id );
		if ( null === $client ) {
			return self::not_connected();
		}

		$page = $this->list_page( $client, $config, $cursor );
		if ( $page instanceof WP_Error && 'cortext_linear_unauthorized' === $page->get_error_code() ) {
			// Linear no longer takes the key, so it's forgotten and whoever
			// created the collection is asked to connect again.
			( new Connection( $user_id ) )->delete();
		}
		return $page;
	}

	/**
	 * One page of rows, as `fetch` returns it.
	 *
	 * @param Client $client Client.
	 * @param array  $config Collection settings.
	 * @param array  $cursor Where the sync is.
	 * @return array|WP_Error
	 */
	private function list_page( Client $client, array $config, array $cursor ): array|WP_Error {
		$since  = empty( $cursor['full'] ) ? (string) ( $cursor['since'] ?? '' ) : '';
		$filter = array( 'team' => array( 'id' => array( 'eq' => (string) ( $config['team'] ?? '' ) ) ) );
		if ( '' !== $since ) {
			$filter['updatedAt'] = array( 'gt' => $since );
		}

		// By creation, so an issue updated while the listing pages through
		// stays where it was instead of moving past the page being read.
		$data = $client->query(
			'query Issues($filter: IssueFilter, $after: String) { issues(filter: $filter, orderBy: createdAt, first: ' . self::PER_PAGE . ', after: $after) {'
				. ' nodes { id identifier title description priority estimate dueDate createdAt updatedAt completedAt url'
				. ' state { name color } assignee { displayName } project { name color }'
				. ' labels(first: ' . self::LABELS_PER_ISSUE . ') { nodes { name color } }'
				. ' comments(first: ' . self::COMMENTS_PER_PAGE . ', orderBy: createdAt) { ' . self::COMMENT_FIELDS . ' } }'
				. ' pageInfo { hasNextPage endCursor } } }',
			array(
				'filter' => $filter,
				'after'  => $cursor['after'] ?? null,
			)
		);
		if ( $data instanceof WP_Error ) {
			return $data;
		}

		$rows    = array();
		$options = array(
			'status'  => array(),
			'labels'  => array(),
			'project' => array(),
		);
		foreach ( (array) ( $data['issues']['nodes'] ?? array() ) as $issue ) {
			if ( ! is_array( $issue ) || empty( $issue['id'] ) ) {
				continue;
			}
			$comments = $this->comments( $client, $issue );
			if ( $comments instanceof WP_Error ) {
				return $comments;
			}
			$rows[] = $this->row( $issue, $comments );

			if ( isset( $issue['state']['name'] ) ) {
				$options['status'][] = self::status_option( $issue['state'] );
			}
			foreach ( (array) ( $issue['labels']['nodes'] ?? array() ) as $label ) {
				$options['labels'][] = array(
					'value' => (string) ( $label['name'] ?? '' ),
					'color' => OptionPalette::nearest( (string) ( $label['color'] ?? '' ) ),
				);
			}
			if ( isset( $issue['project']['name'] ) ) {
				$options['project'][] = array(
					'value' => (string) $issue['project']['name'],
					'color' => OptionPalette::nearest( (string) ( $issue['project']['color'] ?? '' ) ),
				);
			}
		}

		$page_info = (array) ( $data['issues']['pageInfo'] ?? array() );
		return array(
			'rows'     => $rows,
			'options'  => $options,
			'cursor'   => empty( $page_info['hasNextPage'] ) ? null : array_merge( $cursor, array( 'after' => (string) ( $page_info['endCursor'] ?? '' ) ) ),
			// Without a time to go from, the listing has every issue.
			'complete' => '' === $since,
		);
	}

	/**
	 * Every comment on an issue, oldest first: the ones that came with it,
	 * and the pages after those.
	 *
	 * @param Client $client Client.
	 * @param array  $issue  Linear issue.
	 * @return array[]|WP_Error
	 */
	private function comments( Client $client, array $issue ): array|WP_Error {
		$page     = (array) ( $issue['comments'] ?? array() );
		$comments = array();
		while ( true ) {
			$comments = array_merge( $comments, array_filter( (array) ( $page['nodes'] ?? array() ), 'is_array' ) );
			if ( empty( $page['pageInfo']['hasNextPage'] ) ) {
				break;
			}
			$data = $client->query(
				'query Comments($id: String!, $after: String) { issue(id: $id) { comments(first: ' . self::COMMENTS_PER_PAGE . ', orderBy: createdAt, after: $after) { ' . self::COMMENT_FIELDS . ' } } }',
				array(
					'id'    => (string) $issue['id'],
					'after' => (string) ( $page['pageInfo']['endCursor'] ?? '' ),
				)
			);
			if ( $data instanceof WP_Error ) {
				return $data;
			}
			$page = (array) ( $data['issue']['comments'] ?? array() );
		}
		usort( $comments, static fn( array $a, array $b ): int => strcmp( (string) ( $a['createdAt'] ?? '' ), (string) ( $b['createdAt'] ?? '' ) ) );
		return $comments;
	}

	/**
	 * A row from an issue and its comments.
	 *
	 * @param array   $issue    Linear issue.
	 * @param array[] $comments Its comments, oldest first.
	 */
	private function row( array $issue, array $comments ): array {
		return array(
			'id'          => (string) $issue['id'],
			'title'       => (string) ( $issue['title'] ?? '' ),
			'values'      => array(
				'identifier' => (string) ( $issue['identifier'] ?? '' ),
				'status'     => (string) ( $issue['state']['name'] ?? '' ),
				'priority'   => (string) (int) ( $issue['priority'] ?? 0 ),
				'assignee'   => (string) ( $issue['assignee']['displayName'] ?? '' ),
				'labels'     => array_values( array_filter( array_map( static fn( $label ) => (string) ( $label['name'] ?? '' ), (array) ( $issue['labels']['nodes'] ?? array() ) ) ) ),
				'project'    => (string) ( $issue['project']['name'] ?? '' ),
				'estimate'   => $issue['estimate'] ?? null,
				'due'        => (string) ( $issue['dueDate'] ?? '' ),
				'created'    => (string) ( $issue['createdAt'] ?? '' ),
				'updated'    => (string) ( $issue['updatedAt'] ?? '' ),
				'completed'  => (string) ( $issue['completedAt'] ?? '' ),
				'link'       => (string) ( $issue['url'] ?? '' ),
			),
			'edited_time' => (string) ( $issue['updatedAt'] ?? '' ),
			'content'     => Discussion::content(
				self::html( (string) ( $issue['description'] ?? '' ) ),
				array_map(
					static fn( array $comment ): array => array(
						'author'     => (string) ( $comment['user']['displayName'] ?? __( 'Someone', 'cortext' ) ),
						'created_at' => (string) ( $comment['createdAt'] ?? '' ),
						'html'       => self::html( (string) ( $comment['body'] ?? '' ) ),
					),
					$comments
				)
			),
		);
	}

	/**
	 * HTML from Linear's Markdown, the GitHub-flavored kind. HTML written
	 * in it shows as text, and links that could run scripts are dropped.
	 *
	 * @param string $markdown Markdown.
	 */
	private static function html( string $markdown ): string {
		static $converter = null;
		if ( '' === trim( $markdown ) ) {
			return '';
		}
		$converter ??= new GithubFlavoredMarkdownConverter(
			array(
				'html_input'         => 'escape',
				'allow_unsafe_links' => false,
			)
		);
		return (string) $converter->convert( $markdown );
	}

	/**
	 * A status option from a workflow state.
	 *
	 * @param array $state `{ name, color }`.
	 */
	private static function status_option( array $state ): array {
		return array(
			'value' => (string) ( $state['name'] ?? '' ),
			'color' => OptionPalette::nearest( (string) ( $state['color'] ?? '' ) ),
		);
	}

	/**
	 * A priority's name in the site's language.
	 *
	 * @param string $priority Linear's number for it, 0 to 4.
	 */
	private static function priority_label( string $priority ): string {
		return match ( $priority ) {
			'1'     => __( 'Urgent', 'cortext' ),
			'2'     => __( 'High', 'cortext' ),
			'3'     => __( 'Medium', 'cortext' ),
			'4'     => __( 'Low', 'cortext' ),
			default => __( 'No priority', 'cortext' ),
		};
	}

	private static function not_connected(): WP_Error {
		return new WP_Error( 'cortext_linear_not_connected', __( 'Couldn\'t reach Linear: connect it first.', 'cortext' ), array( 'status' => 409 ) );
	}

	private function client( int $user_id ): ?Client {
		$key = ( new Connection( $user_id ) )->token();
		return null === $key ? null : new Client( $key );
	}
}
