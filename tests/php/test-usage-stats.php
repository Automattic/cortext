<?php
/**
 * Tests for Cortext\Runtime\UsageStats and its REST endpoint.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\Rest\TourController;
use Cortext\Rest\UsageStatsController;
use Cortext\Runtime\UsageStats;
use WorDBless\BaseTestCase;
use WP_REST_Request;

final class Test_Usage_Stats extends BaseTestCase {

	/**
	 * Counters sent, as `group => bin` pairs in order.
	 *
	 * @var array<int,array{0:string,1:string}>
	 */
	private array $sent = array();

	public function set_up(): void {
		parent::set_up();
		$this->sent = array();
		add_filter( 'pre_http_request', array( $this, 'capture' ), 10, 3 );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'capture' ), 10 );
		delete_option( UsageStats::SHARING_OPTION );
		delete_option( UsageStats::STATE_OPTION );
		delete_option( UsageStats::FEATURES_OPTION );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	/**
	 * Records pixel requests instead of sending them.
	 *
	 * @param false|array $response    Short-circuit response.
	 * @param array       $parsed_args Request arguments.
	 * @param string      $url         Request URL.
	 * @return array
	 */
	public function capture( $response, $parsed_args, $url ): array {
		$this->assertStringStartsWith( 'https://pixel.wp.com/g.gif?', $url );
		$this->assertFalse( $parsed_args['blocking'] );
		$this->assertSame( 'Cortext/test', $parsed_args['user-agent'] );
		parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
		$this->assertSame( 'wpcom-no-pv', $query['v'] );
		unset( $query['v'] );
		$this->sent = array_merge( $this->sent, $this->counts( $query ) );
		return array(
			'headers'  => array(),
			'body'     => '',
			'response' => array(
				'code'    => 200,
				'message' => 'OK',
			),
		);
	}

	public function test_the_plugin_sends_nothing_until_an_admin_turns_it_on(): void {
		$usage = new UsageStats();

		$this->assertFalse( $usage->is_enabled() );
		$this->assertFalse( $usage->send( array( UsageStats::GROUP_TOUR => array( 'welcome' ) ) ) );
		$this->assertNull( $usage->visit_url() );

		$this->assertSame( array(), $this->sent );
	}

	/**
	 * The desktop app shares unless someone turns it off.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_desktop_app_shares_until_turned_off(): void {
		define( 'CORTEXT_DESKTOP', true );
		$usage = new UsageStats();

		$this->assertTrue( $usage->is_enabled() );
		$this->assertSame( 'desktop', $usage->surface() );
		$this->assertFalse( $usage->to_client_settings()['decided'] );

		$usage->set_enabled( false );
		$this->assertTrue( $usage->to_client_settings()['decided'] );
		$this->assertFalse( $usage->is_enabled() );
		$this->assertNull( $usage->visit_url() );
	}

	/**
	 * The constant fixes the choice and hides it.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_constant_overrides_the_saved_choice(): void {
		define( 'CORTEXT_DESKTOP', true );
		define( 'CORTEXT_USAGE_SHARING', false );
		$usage = new UsageStats();
		$usage->set_enabled( true );

		$this->assertTrue( $usage->is_locked() );
		$this->assertFalse( $usage->is_enabled() );
		$this->assertSame(
			array(
				'enabled' => false,
				'locked'  => true,
				'decided' => true,
			),
			$usage->to_client_settings()
		);
	}

	/**
	 * A site that fixed the choice in wp-config.php can't change it over REST.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_the_endpoint_refuses_a_locked_choice(): void {
		define( 'CORTEXT_USAGE_SHARING', false );
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$response = $this->put_enabled( true );

		$this->assertSame( 409, $response->get_status() );
		$this->assertFalse( ( new UsageStats() )->is_enabled() );
	}

	public function test_only_known_counters_are_sent(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );

		$this->assertFalse( $usage->send( array( 'something-else' => array( 'welcome' ) ) ) );
		$this->assertFalse( $usage->send( array( UsageStats::GROUP_TOUR => array( 'Has Spaces', str_repeat( 'a', 33 ) ) ) ) );
		$this->assertTrue(
			$usage->send(
				array(
					UsageStats::GROUP_TOUR   => array( 'welcome', 'Has Spaces', 'import' ),
					UsageStats::GROUP_IMPORT => array( 'notion-done' ),
				)
			)
		);

		$this->assertSame(
			array(
				array( UsageStats::GROUP_TOUR, 'welcome' ),
				array( UsageStats::GROUP_TOUR, 'import' ),
				array( UsageStats::GROUP_IMPORT, 'notion-done' ),
			),
			$this->sent
		);
	}

	public function test_a_visit_counts_once_a_day(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );

		$first  = $usage->visit_url();
		$second = $usage->visit_url();

		$this->assertSame(
			array(
				array( UsageStats::GROUP_FIRST, 'plugin' ),
				array( UsageStats::GROUP_DOCS, 'docs-0' ),
				array( UsageStats::GROUP_ACTIVE, 'plugin' ),
				array( UsageStats::GROUP_VERSION, 'test' ),
			),
			$this->url_counts( $first )
		);
		$this->assertNull( $second );
		$this->assertSame( array(), $this->sent, 'The browser loads visit counts, not the server.' );
	}

	public function test_a_return_in_the_second_week_counts_once(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );
		$week_ago = gmdate( 'Y-m-d', time() - 8 * DAY_IN_SECONDS );
		update_option(
			UsageStats::STATE_OPTION,
			array(
				'first' => $week_ago,
				'last'  => $week_ago,
				'docs'  => gmdate( 'o-W' ),
			)
		);

		$return = $usage->visit_url();
		update_option( UsageStats::STATE_OPTION, array( 'last' => '2000-01-01' ) + get_option( UsageStats::STATE_OPTION ) );
		$next_day = $usage->visit_url();

		$this->assertSame(
			array(
				array( UsageStats::GROUP_WEEK2, 'plugin' ),
				array( UsageStats::GROUP_ACTIVE, 'plugin' ),
				array( UsageStats::GROUP_VERSION, 'test' ),
			),
			$this->url_counts( $return )
		);
		$this->assertSame(
			array(
				array( UsageStats::GROUP_ACTIVE, 'plugin' ),
				array( UsageStats::GROUP_VERSION, 'test' ),
			),
			$this->url_counts( $next_day )
		);
	}

	/**
	 * Only a return 7 to 13 days after the first open counts as the second week.
	 *
	 * @dataProvider second_week_days
	 *
	 * @param int  $days_ago When the first open was.
	 * @param bool $counts   Whether today counts as a second-week return.
	 */
	public function test_the_second_week_runs_from_day_7_to_day_13( int $days_ago, bool $counts ): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );
		$first = gmdate( 'Y-m-d', time() - $days_ago * DAY_IN_SECONDS );
		update_option(
			UsageStats::STATE_OPTION,
			array(
				'first' => $first,
				'last'  => $first,
			)
		);

		$this->assertSame(
			$counts,
			in_array( array( UsageStats::GROUP_WEEK2, 'plugin' ), $this->url_counts( $usage->visit_url() ), true )
		);
	}

	/**
	 * Days since the first open, and whether a return then counts.
	 *
	 * @return array<string,array{0:int,1:bool}>
	 */
	public function second_week_days(): array {
		return array(
			'day 6'  => array( 6, false ),
			'day 7'  => array( 7, true ),
			'day 13' => array( 13, true ),
			'day 14' => array( 14, false ),
		);
	}

	public function test_a_return_in_the_fifth_week_counts_once(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );
		$first = gmdate( 'Y-m-d', time() - 30 * DAY_IN_SECONDS );
		update_option(
			UsageStats::STATE_OPTION,
			array(
				'first' => $first,
				'last'  => $first,
				'week2' => true,
				'docs'  => gmdate( 'o-W' ),
			)
		);

		$return = $usage->visit_url();
		update_option( UsageStats::STATE_OPTION, array( 'last' => '2000-01-01' ) + get_option( UsageStats::STATE_OPTION ) );

		$this->assertContains( array( UsageStats::GROUP_MONTH2, 'plugin' ), $this->url_counts( $return ) );
		$this->assertNotContains( array( UsageStats::GROUP_MONTH2, 'plugin' ), $this->url_counts( $usage->visit_url() ) );
	}

	/**
	 * The workspace size goes out once a week, as a range of documents.
	 *
	 * @dataProvider workspace_sizes
	 *
	 * @param int    $total Documents not in the trash.
	 * @param string $range Range it counts as.
	 */
	public function test_the_workspace_size_counts_once_a_week_as_a_range( int $total, string $range ): void {
		( new Document() )->register_post_type();
		$usage = new UsageStats();
		$usage->set_enabled( true );
		$counts = static fn () => (object) array(
			'private' => $total,
			'trash'   => 50,
		);
		add_filter( 'wp_count_posts', $counts );

		$first = $usage->visit_url();
		update_option( UsageStats::STATE_OPTION, array( 'last' => '2000-01-01' ) + get_option( UsageStats::STATE_OPTION ) );
		$same_week = $usage->visit_url();
		remove_filter( 'wp_count_posts', $counts );

		$this->assertContains( array( UsageStats::GROUP_DOCS, $range ), $this->url_counts( $first ) );
		$this->assertNotContains( array( UsageStats::GROUP_DOCS, $range ), $this->url_counts( $same_week ) );
	}

	/**
	 * Document totals and the range each one counts as.
	 *
	 * @return array<string,array{0:int,1:string}>
	 */
	public function workspace_sizes(): array {
		return array(
			'empty'     => array( 0, 'docs-0' ),
			'a few'     => array( 9, 'docs-1-9' ),
			'tens'      => array( 10, 'docs-10-99' ),
			'hundreds'  => array( 999, 'docs-100-999' ),
			'thousands' => array( 1000, 'docs-1000-plus' ),
		);
	}

	public function test_a_feature_counts_once_a_day_and_only_from_the_list(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );

		$this->assertTrue( $usage->count_feature( 'board' ) );
		$this->assertFalse( $usage->count_feature( 'board' ) );
		$this->assertFalse( $usage->count_feature( 'not-a-feature' ) );
		$this->assertTrue( $usage->count_feature( 'formula' ) );

		$this->assertSame(
			array(
				array( UsageStats::GROUP_FEATURE, 'board' ),
				array( UsageStats::GROUP_FEATURE, 'formula' ),
			),
			$this->sent
		);
	}

	public function test_a_feature_counts_again_the_next_day(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );
		update_option( UsageStats::FEATURES_OPTION, array( 'board' => gmdate( 'Y-m-d', time() - DAY_IN_SECONDS ) ) );

		$this->assertTrue( $usage->count_feature( 'board' ) );
		$this->assertSame( array( array( UsageStats::GROUP_FEATURE, 'board' ) ), $this->sent );
	}

	public function test_the_browser_learns_which_features_were_counted_today(): void {
		$usage = new UsageStats();
		$usage->set_enabled( true );
		update_option( UsageStats::FEATURES_OPTION, array( 'grid' => gmdate( 'Y-m-d', time() - DAY_IN_SECONDS ) ) );
		$usage->count_feature( 'board' );

		$this->assertSame( array( 'board' ), $usage->features_counted_today() );
	}

	public function test_features_are_not_counted_while_sharing_is_off(): void {
		wp_set_current_user( $this->create_user( 'author' ) );

		$this->assertFalse( ( new UsageStats() )->count_feature( 'board' ) );
		$this->assertSame( 204, $this->post_feature( 'board' )->get_status() );
		$this->assertSame( array(), $this->sent );
	}

	public function test_any_cortext_user_can_count_a_feature_but_only_a_listed_one(): void {
		( new UsageStats() )->set_enabled( true );
		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->post_feature( 'board' )->get_status() );

		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertSame( 400, $this->post_feature( 'anything' )->get_status() );
		$this->assertSame( 204, $this->post_feature( 'board' )->get_status() );
		$this->assertSame( array( array( UsageStats::GROUP_FEATURE, 'board' ) ), $this->sent );
	}

	public function test_tour_progress_counts_new_steps_and_turning_it_off(): void {
		( new UsageStats() )->set_enabled( true );
		wp_set_current_user( $this->create_user( 'editor' ) );
		$tour = new TourController();

		$tour->update_state( $this->tour_request( false, array( 'welcome' ) ) );
		$tour->update_state( $this->tour_request( false, array( 'welcome', 'collection' ) ) );
		$tour->update_state( $this->tour_request( true, array( 'welcome', 'collection' ) ) );

		$this->assertSame(
			array(
				array( UsageStats::GROUP_TOUR, 'welcome' ),
				array( UsageStats::GROUP_TOUR, 'collection' ),
				array( UsageStats::GROUP_TOUR, 'off' ),
			),
			$this->sent
		);
	}

	public function test_only_admins_change_the_setting(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertSame( 403, $this->put_enabled( true )->get_status() );
		$this->assertFalse( ( new UsageStats() )->is_enabled() );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$response = $this->put_enabled( true );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				'enabled' => true,
				'locked'  => false,
				'decided' => true,
			),
			$response->get_data()
		);
		$this->assertTrue( ( new UsageStats() )->is_enabled() );
	}

	/**
	 * Counts a feature through the REST route.
	 *
	 * @param string $feature Feature name.
	 */
	private function post_feature( string $feature ): \WP_REST_Response {
		$GLOBALS['wp_rest_server'] = new \WP_REST_Server();
		( new UsageStatsController() )->register();
		do_action( 'rest_api_init' );
		$request = new WP_REST_Request( 'POST', '/cortext/v1/usage-stats/count' );
		$request->set_body_params( array( 'feature' => $feature ) );
		return rest_do_request( $request );
	}

	/**
	 * Saves the choice through the REST route.
	 *
	 * @param bool $enabled Whether to share.
	 */
	private function put_enabled( bool $enabled ): \WP_REST_Response {
		$GLOBALS['wp_rest_server'] = new \WP_REST_Server();
		( new UsageStatsController() )->register();
		do_action( 'rest_api_init' );
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/usage-stats' );
		$request->set_body_params( array( 'enabled' => $enabled ) );
		return rest_do_request( $request );
	}

	/**
	 * Reads the counts a pixel URL carries.
	 *
	 * @param string|null $url Pixel URL.
	 * @return array<int,array{0:string,1:string}>
	 */
	private function url_counts( ?string $url ): array {
		$this->assertIsString( $url );
		$this->assertStringStartsWith( 'https://pixel.wp.com/g.gif?', $url );
		parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
		$this->assertSame( 'wpcom-no-pv', $query['v'] );
		return $this->counts( $query );
	}

	/**
	 * Splits `x_<group>=<bin>,<bin>` query args into group and bin pairs.
	 *
	 * @param array<string,string> $query Parsed query args.
	 * @return array<int,array{0:string,1:string}>
	 */
	private function counts( array $query ): array {
		unset( $query['v'] );
		$counts = array();
		foreach ( $query as $key => $bins ) {
			foreach ( explode( ',', (string) $bins ) as $bin ) {
				$counts[] = array( substr( (string) $key, 2 ), $bin );
			}
		}
		return $counts;
	}

	/**
	 * Builds a tour update request.
	 *
	 * @param bool     $off  Whether the tour is off.
	 * @param string[] $done Finished steps.
	 */
	private function tour_request( bool $off, array $done ): WP_REST_Request {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/tour' );
		$request->set_param( 'off', $off );
		$request->set_param( 'done', $done );
		return $request;
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
