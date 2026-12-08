<?php
/**
 * Plugin Name: Cortext e2e fake GitHub
 * Description: Answers GitHub API requests made with the e2e token from a
 * small fixture, so synced collection specs run without a GitHub account.
 * Requests with any other token go to GitHub as usual.
 *
 * @package Cortext
 */

declare( strict_types=1 );

defined( 'ABSPATH' ) || exit;

add_filter(
	'pre_http_request',
	static function ( $preempt, array $args, string $url ) {
		$token = (string) ( $args['headers']['Authorization'] ?? '' );
		if ( ! str_starts_with( $url, 'https://api.github.com/' ) || 'Bearer cortext-e2e-fake-github' !== $token ) {
			return $preempt;
		}

		$answer = static fn( int $status, $body ): array => array(
			'headers'  => array(),
			'body'     => (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
		);

		$now    = gmdate( 'Y-m-d\TH:i:s\Z', time() - HOUR_IN_SECONDS );
		$issues = array(
			array(
				'id'         => 9001,
				'number'     => 12,
				'title'      => 'Flamingos wobble on the board view',
				'state'      => 'open',
				'labels'     => array(
					array(
						'name'  => 'bug',
						'color' => 'd73a4a',
					),
				),
				'assignees'  => array( array( 'login' => 'ada' ) ),
				'milestone'  => array( 'title' => '0.6' ),
				'user'       => array( 'login' => 'grace' ),
				'comments'   => 1,
				'created_at' => '2026-11-30T09:00:00Z',
				'updated_at' => $now,
				'closed_at'  => null,
				'html_url'   => 'https://github.com/acme/widgets/issues/12',
				'body_html'  => '<p>Cards <strong>wobble</strong> when dragged.</p><ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled> Reproduce</li><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> Fix</li></ul>',
			),
			array(
				'id'           => 9002,
				'number'       => 13,
				'title'        => 'Teach the importer to whistle',
				'state'        => 'closed',
				'labels'       => array(
					array(
						'name'  => 'enhancement',
						'color' => 'a2eeef',
					),
				),
				'assignees'    => array(),
				'milestone'    => null,
				'user'         => array( 'login' => 'ada' ),
				'comments'     => 0,
				'created_at'   => '2026-12-01T09:00:00Z',
				'updated_at'   => $now,
				'closed_at'    => $now,
				'html_url'     => 'https://github.com/acme/widgets/pull/13',
				'body_html'    => '<p>Adds a whistle.</p>',
				'pull_request' => array( 'merged_at' => $now ),
			),
		);

		$path = (string) wp_parse_url( $url, PHP_URL_PATH );
		if ( '/user' === $path ) {
			return $answer( 200, array( 'login' => 'e2e-octocat' ) );
		}
		if ( '/repos/acme/widgets' === strtolower( $path ) ) {
			return $answer( 200, array( 'full_name' => 'acme/widgets' ) );
		}
		if ( '/repos/acme/widgets/issues/12/comments' === $path ) {
			return $answer(
				200,
				array(
					array(
						'user'       => array( 'login' => 'ada' ),
						'created_at' => '2026-12-01T10:00:00Z',
						'body_html'  => '<p>Seen it with a pelican too.</p>',
					),
				)
			);
		}
		if ( '/repos/acme/widgets/issues' === $path ) {
			parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
			$state = (string) ( $query['state'] ?? 'open' );
			return $answer( 200, array_values( array_filter( $issues, static fn( array $issue ): bool => 'all' === $state || $issue['state'] === $state ) ) );
		}
		return $answer( 404, array( 'message' => 'Not Found' ) );
	},
	10,
	3
);
