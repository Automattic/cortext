<?php
/**
 * Tests for synced collections of Linear issues.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Linear\Connection;
use Cortext\Rest\LinearController;
use Cortext\Rest\SourcesController;
use Cortext\Sources\LinearIssues;
use Cortext\Sources\Sources;
use Cortext\Sync\SyncRunner;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Sources_Linear extends BaseTestCase {

	use SyncedCollectionsHarness;

	private const KEY = 'lin_api_good';

	private const TEAM = 'team-eng';

	/**
	 * Issues Linear has, by id.
	 *
	 * @var array<string,array>
	 */
	private array $issues = array();

	/**
	 * Comments by issue id.
	 *
	 * @var array<string,array[]>
	 */
	private array $comments = array();

	/**
	 * GraphQL requests, in order, as `{ query, variables }`.
	 *
	 * @var array[]
	 */
	private array $requests = array();

	private bool $rate_limited = false;

	private int $admin_id;

	public function set_up(): void {
		parent::set_up();
		$this->set_up_synced_collections();

		$this->issues       = array();
		$this->comments     = array();
		$this->requests     = array();
		$this->rate_limited = false;
		add_filter( 'pre_http_request', array( $this, 'fake_linear' ), 10, 3 );
		add_filter( 'cortext_sources', array( LinearIssues::class, 'register' ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		( new LinearController() )->register();
		do_action( 'rest_api_init' );

		$this->admin_id = $this->create_user( 'administrator' );
		wp_set_current_user( $this->admin_id );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_linear' ), 10 );
		$this->tear_down_synced_collections();
		parent::tear_down();
	}

	public function test_connecting_checks_the_key_and_never_returns_it(): void {
		$response = $this->connect( self::KEY );

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( $response->get_data()['connected'] );
		$this->assertSame( 'Acme', $response->get_data()['organization'] );
		$this->assertStringNotContainsString( self::KEY, (string) wp_json_encode( $response->get_data() ) );
		$this->assertSame( self::KEY, ( new Connection( $this->admin_id ) )->token() );

		$this->assertSame( 401, $this->connect( 'lin_api_bad' )->get_status() );
		$this->assertSame( self::KEY, ( new Connection( $this->admin_id ) )->token(), 'A rejected key leaves the connection as it was.' );
	}

	public function test_teams_come_from_the_current_users_key(): void {
		$this->assertSame( 409, rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/linear/teams' ) )->get_status() );

		$this->connect( self::KEY );
		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/linear/teams' ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( 'Design', 'Engineering' ), array_column( $response->get_data(), 'name' ) );
	}

	public function test_a_team_needs_a_connection_and_access(): void {
		$this->assertSame( 'cortext_linear_not_connected', $this->create( self::TEAM )->get_data()['code'] );

		$this->connect( self::KEY );
		$this->assertSame( 'cortext_linear_team', $this->create( '' )->get_data()['code'] );
		$this->assertSame( 400, $this->create( 'team-secret' )->get_status() );

		$created = $this->create( self::TEAM );
		$this->assertSame( 201, $created->get_status() );
		$source = Sources::describe( $created->get_data()['id'] );
		$this->assertSame( 'Engineering', $source['label'] );
		$this->assertSame( 'https://linear.app/acme/team/ENG/all', $source['url'] );
	}

	public function test_the_first_sync_brings_issues_with_their_properties(): void {
		$this->issue(
			1,
			'Wobbly widget',
			array(
				'priority'    => 1,
				'estimate'    => 3,
				'dueDate'     => '2026-12-24',
				'completedAt' => '2026-12-05T10:00:00.000Z',
				'state'       => array(
					'name'  => 'Done',
					'color' => '#5e6ad2',
				),
				'assignee'    => array( 'displayName' => 'ada' ),
				'project'     => array(
					'name'  => 'Launch',
					'color' => '#f2994a',
				),
				'labels'      => array(
					'nodes' => array(
						array(
							'name'  => 'Bug',
							'color' => '#eb5757',
						),
					),
				),
			)
		);
		$this->issue( 2, 'Plain' );
		$id = $this->synced_collection();

		$this->sync_until_done( $id );

		$rows   = $this->rows( $id );
		$row    = $rows['issue-1'];
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'Wobbly widget', get_post_field( 'post_title', $row ) );
		$this->assertSame( 'ENG-1', $this->value( $row, $fields['identifier'] ) );
		$this->assertSame( 'Done', $this->value( $row, $fields['status'] ) );
		$this->assertSame( '1', $this->value( $row, $fields['priority'] ) );
		$this->assertSame( '0', $this->value( $rows['issue-2'], $fields['priority'] ) );
		$this->assertSame( 'ada', $this->value( $row, $fields['assignee'] ) );
		$this->assertSame( array( 'Bug' ), get_post_meta( $row, 'field-' . $fields['labels']['id'], false ) );
		$this->assertSame( 'Launch', $this->value( $row, $fields['project'] ) );
		$this->assertSame( '3', $this->value( $row, $fields['estimate'] ) );
		$this->assertSame( '2026-12-24', $this->value( $row, $fields['due'] ) );
		$this->assertNotSame( '', $this->value( $row, $fields['completed'] ) );
		$this->assertSame( 'https://linear.app/acme/issue/ENG-1', $this->value( $row, $fields['link'] ) );

		$status = $this->options( $fields['status'] );
		$this->assertSame( array( 'Todo', 'In Progress', 'Done' ), array_column( $status, 'value' ), 'Statuses follow the team\'s workflow.' );
		$this->assertSame( 'blue', $status[2]['color'] );
		$priority = $this->options( $fields['priority'] );
		$this->assertSame( array( '0', '1', '2', '3', '4' ), array_column( $priority, 'value' ) );
		$this->assertSame( 'Urgent', $priority[1]['label'] );
		$this->assertSame( 'red', $this->options( $fields['labels'] )[0]['color'] );
		$this->assertSame( 'orange', $this->options( $fields['project'] )[0]['color'] );
	}

	public function test_markdown_and_comments_become_blocks(): void {
		$this->issue(
			1,
			'Wobbly widget',
			array(
				'description' => "The widget **wobbles**.\n\n- [x] Reproduce it\n- [ ] Fix it\n\n```php\necho 'wobble';\n```\n\n| Size | Wobbles |\n| --- | --- |\n| S | no |\n\n<script>alert(1)</script> [click](javascript:alert%281%29)",
			)
		);
		for ( $i = 1; $i <= 52; $i++ ) {
			$this->comments['issue-1'][] = array(
				'body'      => 1 === $i ? 'Seen it on a ~~flamingo~~ heron too.' : "Comment {$i}",
				'createdAt' => sprintf( '2026-12-02T10:%02d:00.000Z', $i ),
				'user'      => array( 'displayName' => 1 === $i ? 'grace' : 'ada' ),
			);
		}
		$id = $this->synced_collection();

		$this->sync_until_done( $id );

		$content = get_post_field( 'post_content', $this->rows( $id )['issue-1'] );
		$this->assertStringContainsString( '<strong>wobbles</strong>', $content );
		$blocks = parse_blocks( $content );
		$names  = array_column( $blocks, 'blockName' );
		$this->assertContains( 'core/code', $names );
		$this->assertContains( 'core/table', $names );
		$list = $blocks[ array_search( 'core/list', $names, true ) ];
		$this->assertTrue( $list['attrs']['toDo'] );
		$this->assertTrue( $list['innerBlocks'][0]['attrs']['checked'] );
		$this->assertFalse( $list['innerBlocks'][1]['attrs']['checked'] );
		$this->assertStringNotContainsString( '<script', $content );
		$this->assertStringNotContainsString( 'href="javascript', $content );
		$this->assertStringContainsString( '<s>flamingo</s>', $content );
		$this->assertStringContainsString( '<strong>grace</strong>', $content );
		$this->assertStringContainsString( 'Comment 52', $content, 'Comments past the first page come too.' );
		$this->assertLessThan( strpos( $content, 'Comment 52' ), strpos( $content, 'Comment 51' ) );
		$this->assertSame( $content, serialize_blocks( parse_blocks( $content ) ), 'The content is valid block markup.' );
	}

	public function test_a_later_sync_only_asks_for_what_changed(): void {
		$this->issue( 1, 'Bug' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row      = $this->rows( $id )['issue-1'];
		$priority = $this->add_field( $id, 'Notes' );
		update_post_meta( $row, "field-{$priority}", 'Look again' );

		$this->issue(
			1,
			'Bug',
			array(
				'state'     => array(
					'name'  => 'In Progress',
					'color' => '#f2c94c',
				),
				'updatedAt' => gmdate( 'Y-m-d\TH:i:s.000\Z', time() + 60 ),
			)
		);
		$this->requests = array();
		$this->sync_until_done( $id );

		$this->assertSame( 'In Progress', $this->value( $row, SyncRunner::source_fields( $id )['status'] ) );
		$this->assertSame( 'Look again', get_post_meta( $row, "field-{$priority}", true ), 'Properties added in Cortext keep their values.' );
		$this->assertNotEmpty( $this->requests[0]['variables']['filter']['updatedAt']['gt'] ?? '', 'A later sync asks for what changed since the last one.' );
	}

	public function test_a_full_sync_takes_out_deleted_issues(): void {
		for ( $number = 1; $number <= 52; $number++ ) {
			$this->issue( $number, "Issue {$number}" );
		}
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$this->assertCount( 52, $this->rows( $id ), 'Every page comes in.' );
		$gone = $this->rows( $id )['issue-2'];

		unset( $this->issues['issue-2'] );
		$this->sync_until_done( $id );
		$this->assertSame( 'private', get_post_status( $gone ), 'A sync of what changed can\'t tell what was deleted.' );

		$this->sync_until_done( $id, true );
		$this->assertSame( 'trash', get_post_status( $gone ) );
		$this->assertSame( 'private', get_post_status( $this->rows( $id )['issue-52'] ) );
	}

	public function test_a_key_linear_turns_down_is_forgotten_so_its_owner_can_connect_again(): void {
		$this->issue( 1, 'Bug' );
		$id = $this->synced_collection();
		update_user_meta( $this->admin_id, Connection::META_KEY, array( 'token' => 'lin_api_revoked' ) );

		$response = $this->sync( $id );

		$this->assertSame( 401, $response->get_status() );
		$this->assertNull( ( new Connection( $this->admin_id ) )->token() );
		$this->assertFalse( Sources::describe( $id )['can_sync'] );
	}

	public function test_a_rate_limit_waits_and_carries_on(): void {
		$this->issue( 1, 'Bug' );
		$id                 = $this->synced_collection();
		$this->rate_limited = true;

		$response = $this->sync( $id );

		$this->assertSame( 429, $response->get_status() );
		$this->assertGreaterThan( 20, $response->get_data()['data']['retry_after'], 'It waits until the limit resets.' );
		$asked = count( $this->requests );
		$this->assertSame( 429, $this->sync( $id )->get_status() );
		$this->assertCount( $asked, $this->requests, 'Linear isn\'t asked again before the time it gave.' );
		$this->rate_limited = false;
		$job                = get_option( 'cortext_sync_job_' . $id );
		$job['not_before']  = 0;
		update_option( 'cortext_sync_job_' . $id, $job, false );
		$this->sync_until_done( $id );
		$this->assertCount( 1, $this->rows( $id ) );
	}

	/**
	 * Answers Linear GraphQL requests from the issues in memory, telling
	 * queries apart by what they ask for.
	 *
	 * @param mixed  $preempt Earlier answer.
	 * @param array  $args    Request arguments.
	 * @param string $url     Address.
	 * @return mixed
	 */
	public function fake_linear( $preempt, array $args, string $url ) {
		if ( 'https://api.linear.app/graphql' !== $url ) {
			return $preempt;
		}
		$request          = json_decode( (string) $args['body'], true );
		$query            = (string) $request['query'];
		$variables        = (array) ( $request['variables'] ?? array() );
		$this->requests[] = array(
			'query'     => $query,
			'variables' => $variables,
		);
		if ( self::KEY !== ( $args['headers']['Authorization'] ?? '' ) ) {
			return self::error( 400, 'AUTHENTICATION_ERROR', 'Authentication required, not authenticated' );
		}
		if ( $this->rate_limited ) {
			return self::error( 400, 'RATELIMITED', 'Rate limit exceeded', array( 'x-ratelimit-requests-reset' => (string) ( ( time() + 30 ) * 1000 ) ) );
		}

		if ( str_contains( $query, 'viewer' ) ) {
			return self::answer(
				array(
					'viewer' => array(
						'name'         => 'Ada',
						'organization' => array( 'name' => 'Acme' ),
					),
				)
			);
		}
		if ( str_contains( $query, 'teams(' ) ) {
			return self::answer(
				array(
					'teams' => array(
						'nodes' => array(
							array(
								'id'   => self::TEAM,
								'key'  => 'ENG',
								'name' => 'Engineering',
							),
							array(
								'id'   => 'team-design',
								'key'  => 'DES',
								'name' => 'Design',
							),
						),
					),
				)
			);
		}
		if ( str_contains( $query, 'team(id' ) ) {
			if ( self::TEAM !== ( $variables['id'] ?? '' ) ) {
				return self::error( 400, 'INVALID_INPUT', 'Entity not found: Team' );
			}
			return self::answer( array( 'team' => $this->team() ) );
		}
		if ( str_contains( $query, 'issues(' ) ) {
			return self::answer( array( 'issues' => $this->issue_page( $query, $variables ) ) );
		}
		if ( str_contains( $query, 'issue(id' ) ) {
			preg_match( '/comments\(first: (\d+)/', $query, $first );
			return self::answer(
				array( 'issue' => array( 'comments' => self::page( $this->comments[ $variables['id'] ] ?? array(), (int) $first[1], $variables['after'] ?? null ) ) )
			);
		}
		return self::error( 400, 'GRAPHQL_VALIDATION_FAILED', 'Unknown query' );
	}

	/**
	 * A page of the team's issues, as Linear lists them.
	 *
	 * @param string $query     GraphQL query.
	 * @param array  $variables Its variables.
	 */
	private function issue_page( string $query, array $variables ): array {
		$filter = (array) ( $variables['filter'] ?? array() );
		$since  = isset( $filter['updatedAt']['gt'] ) ? strtotime( (string) $filter['updatedAt']['gt'] ) : null;
		$team   = (string) ( $filter['team']['id']['eq'] ?? '' );
		$issues = array_values(
			array_filter(
				$this->issues,
				static fn( array $issue ): bool => $team === $issue['team']
					&& ( null === $since || strtotime( $issue['updatedAt'] ) > $since )
			)
		);
		usort( $issues, static fn( array $a, array $b ): int => strcmp( $a['createdAt'], $b['createdAt'] ) );

		preg_match( '/issues\([^)]*first: (\d+)/', $query, $first );
		preg_match( '/comments\(first: (\d+)/', $query, $comments_first );
		$page          = self::page( $issues, (int) $first[1], $variables['after'] ?? null );
		$page['nodes'] = array_map(
			function ( array $issue ) use ( $comments_first ): array {
				$issue['comments'] = self::page( $this->comments[ $issue['id'] ] ?? array(), (int) $comments_first[1], null );
				unset( $issue['team'] );
				return $issue;
			},
			$page['nodes']
		);
		return $page;
	}

	/**
	 * A page of a connection, with the position as its cursor.
	 *
	 * @param array       $nodes Everything in the connection.
	 * @param int         $first Page size.
	 * @param string|null $after Cursor to go on from.
	 */
	private static function page( array $nodes, int $first, ?string $after ): array {
		$offset = null === $after ? 0 : (int) $after;
		return array(
			'nodes'    => array_slice( $nodes, $offset, $first ),
			'pageInfo' => array(
				'hasNextPage' => count( $nodes ) > $offset + $first,
				'endCursor'   => (string) ( $offset + $first ),
			),
		);
	}

	private function team(): array {
		return array(
			'id'           => self::TEAM,
			'key'          => 'ENG',
			'name'         => 'Engineering',
			'organization' => array( 'urlKey' => 'acme' ),
			'states'       => array(
				'nodes' => array(
					array(
						'name'     => 'Done',
						'color'    => '#5e6ad2',
						'type'     => 'completed',
						'position' => 0,
					),
					array(
						'name'     => 'In Progress',
						'color'    => '#f2c94c',
						'type'     => 'started',
						'position' => 0,
					),
					array(
						'name'     => 'Todo',
						'color'    => '#e2e2e2',
						'type'     => 'unstarted',
						'position' => 0,
					),
				),
			),
		);
	}

	/**
	 * A canned GraphQL answer.
	 *
	 * @param array $data The query's data.
	 */
	private static function answer( array $data ): array {
		return self::response( 200, array( 'data' => $data ) );
	}

	/**
	 * A canned GraphQL error.
	 *
	 * @param int    $status  HTTP status.
	 * @param string $code    `extensions.code`.
	 * @param string $message Message.
	 * @param array  $headers Headers.
	 */
	private static function error( int $status, string $code, string $message, array $headers = array() ): array {
		return self::response(
			$status,
			array(
				'errors' => array(
					array(
						'message'    => $message,
						'extensions' => array( 'code' => $code ),
					),
				),
			),
			$headers
		);
	}

	/**
	 * A canned HTTP answer.
	 *
	 * @param int   $status  Status.
	 * @param array $body    Body, encoded as JSON.
	 * @param array $headers Headers.
	 */
	private static function response( int $status, array $body, array $headers = array() ): array {
		return array(
			'headers'  => $headers,
			'body'     => (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * Puts an issue on Linear, or changes it.
	 *
	 * @param int    $number Issue number.
	 * @param string $title  Title.
	 * @param array  $extra  Other attributes.
	 */
	private function issue( int $number, string $title, array $extra = array() ): void {
		$this->issues[ "issue-{$number}" ] = array_merge(
			array(
				'id'          => "issue-{$number}",
				'team'        => self::TEAM,
				'identifier'  => "ENG-{$number}",
				'title'       => $title,
				'description' => '',
				'priority'    => 0,
				'estimate'    => null,
				'dueDate'     => null,
				'createdAt'   => sprintf( '2026-11-01T00:%02d:00.000Z', $number ),
				'updatedAt'   => gmdate( 'Y-m-d\TH:i:s.000\Z', time() - HOUR_IN_SECONDS ),
				'completedAt' => null,
				'url'         => "https://linear.app/acme/issue/ENG-{$number}",
				'state'       => array(
					'name'  => 'Todo',
					'color' => '#e2e2e2',
				),
				'assignee'    => null,
				'project'     => null,
				'labels'      => array( 'nodes' => array() ),
			),
			$extra
		);
	}

	private function connect( string $key ): \WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/linear/connection' );
		$request->set_param( 'token', $key );
		return rest_do_request( $request );
	}

	private function create( string $team ): \WP_REST_Response {
		return $this->create_synced( LinearIssues::TYPE, array( 'team' => $team ) );
	}

	private function synced_collection(): int {
		$this->connect( self::KEY );
		return (int) $this->create( self::TEAM )->get_data()['id'];
	}

	/**
	 * A row's value for a source field.
	 *
	 * @param int   $row_id Row document ID.
	 * @param array $field  `{ id, type }`.
	 */
	private function value( int $row_id, array $field ): string {
		return (string) get_post_meta( $row_id, 'field-' . $field['id'], true );
	}

	/**
	 * A source field's options.
	 *
	 * @param array $field `{ id, type }`.
	 * @return array[]
	 */
	private function options( array $field ): array {
		return (array) json_decode( (string) get_post_meta( $field['id'], 'options', true ), true );
	}
}
