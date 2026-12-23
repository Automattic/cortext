<?php
/**
 * Connects an AI tool on this computer to the desktop site, over MCP.
 *
 * Usage: php relay.php /path/to/site
 *
 * The AI tool starts this and talks to it through standard input and output,
 * one JSON message per line. It works with Cortext closed. It stays running for
 * as long as the AI tool does, so it never opens WordPress itself: every
 * message goes to a message.php process that ends once it answers. That way
 * an app update can replace the site's files between two messages.
 *
 * @package Cortext
 */

if ( 'cli' !== PHP_SAPI ) {
	exit;
}

// Standard output only carries answers.
ini_set( 'display_errors', 'stderr' );

require_once __DIR__ . '/ledger.php';

// How long a tool waits for the person to answer the first time.
const CORTEXT_MCP_ANSWER_SECONDS = 45;

// What a tool can ask before the person lets it in: none of it reads documents.
const CORTEXT_MCP_OPEN_METHODS = array( 'initialize', 'ping', 'server/discover', 'tools/list', 'prompts/list', 'resources/list', 'resources/templates/list' );

/**
 * Waits for the person to let the tool in.
 *
 * @param Cortext_AI_Ledger $ledger  Ledger.
 * @param string            $session Session ID.
 * @return array{state:string,roots:int[]|null,hides:int} See Cortext_AI_Ledger::access().
 */
function cortext_mcp_wait_for_access( Cortext_AI_Ledger $ledger, string $session ): array {
	$until  = time() + CORTEXT_MCP_ANSWER_SECONDS;
	$access = $ledger->access( $session );
	while ( Cortext_AI_Ledger::WAITING === $access['state'] && time() < $until ) {
		usleep( 300000 );
		$access = $ledger->access( $session );
	}
	return $access;
}

/**
 * Tells the tool why it can't read.
 *
 * @param string $state State of its access.
 */
function cortext_mcp_refusal( string $state ): string {
	switch ( $state ) {
		case Cortext_AI_Ledger::OFF:
			return 'AI access is turned off in Cortext. Do not try again until the person turns it back on.';
		case Cortext_AI_Ledger::WAITING:
			return 'Cortext is waiting for the person to allow this connection. Ask them to open Cortext and answer, then try again.';
		case Cortext_AI_Ledger::PAUSED:
			return 'The person paused this connection in Cortext. Do not try again until they say so.';
		case 'stopped':
			return 'The person stopped this session in Cortext. Do not try again. They can start a new session.';
		default:
			return 'The person has not allowed this connection to read their Cortext documents. Do not try again.';
	}
}

/**
 * What a tool's call read, by ID.
 *
 * @param string $tool   Tool name.
 * @param array  $input  What the tool asked for.
 * @param string $answer Answer, as JSON.
 * @return array<string,mixed>
 */
function cortext_mcp_what_it_read( string $tool, array $input, string $answer ): array {
	$result = json_decode( $answer, true )['result'] ?? array();
	$data   = $result['structuredContent'] ?? json_decode( $result['content'][0]['text'] ?? '', true );
	$ids    = array_column( $data['items'] ?? array(), 'id' );
	$entry  = array( 'failed' => ! is_array( $data ) || ! empty( $result['isError'] ) );
	switch ( $tool ) {
		case 'cortext-document-get':
			return $entry + array( 'opened' => (int) ( $input['id'] ?? 0 ) );
		case 'cortext-collection-documents-query':
			return $entry + array(
				'collection' => (int) ( $input['collection'] ?? 0 ),
				'found'      => $ids,
			);
		case 'cortext-documents-query':
			return $entry + array(
				'search' => mb_substr( (string) ( $input['search'] ?? '' ), 0, 120 ),
				'found'  => $ids,
			);
		default:
			return $entry + array( 'collections' => count( $ids ) );
	}
}

/**
 * Asks the site for the answer to one message.
 *
 * @param string     $site  Folder that holds the desktop site.
 * @param string     $input Messages to send, one per line.
 * @param int[]|null $roots Documents chosen for the tool, or null for all.
 * @return string The last line of the answer, or an empty string without one.
 */
function cortext_mcp_ask( string $site, string $input, ?array $roots ): string {
	$process = proc_open(
		array( PHP_BINARY, __DIR__ . '/message.php', $site, null === $roots ? 'all' : implode( ',', $roots ) ),
		array( array( 'pipe', 'r' ), array( 'pipe', 'w' ), STDERR ),
		$pipes
	);
	if ( ! $process ) {
		return '';
	}
	fwrite( $pipes[0], $input );
	fclose( $pipes[0] );
	$lines = explode( "\n", trim( (string) stream_get_contents( $pipes[1] ) ) );
	fclose( $pipes[1] );
	proc_close( $process );
	return end( $lines );
}

/**
 * Replaces the site's web addresses with something an AI tool can use. The site
 * has no address that other programs can open, but its files are on this
 * computer, so those turn into their place on disk. The rest only keep the
 * part after the address message.php made up.
 *
 * @param mixed  $value Part of an answer, decoded.
 * @param string $site  Folder that holds the desktop site.
 * @return mixed
 */
function cortext_mcp_localize( $value, string $site ) {
	if ( is_object( $value ) || is_array( $value ) ) {
		foreach ( $value as &$item ) {
			$item = cortext_mcp_localize( $item, $site );
		}
		return $value;
	}
	if ( ! is_string( $value ) ) {
		return $value;
	}
	return preg_replace_callback(
		'~http://127\.0\.0\.1:(\d+)(/[^\s"\'<>()]*)~',
		static function ( array $link ) use ( $site ): string {
			// What the app saved has the address it had then, with another port.
			$uploads = realpath( $site . '/wordpress/wp-content/uploads' );
			$file    = realpath( $site . '/wordpress' . rawurldecode( $link[2] ) );
			// The address can go up with "..", so what counts is where it ends.
			if ( $uploads && $file && str_starts_with( $file, $uploads . DIRECTORY_SEPARATOR ) && is_file( $file ) ) {
				return str_replace( '\\', '/', $file );
			}
			return '1' === $link[1] ? $link[2] : $link[0];
		},
		$value
	);
}

/**
 * Fixes the links in an answer. Tools answer with JSON inside a text, so that
 * one gets decoded too.
 *
 * @param string $answer Answer, as JSON.
 * @param string $site   Folder that holds the desktop site.
 */
function cortext_mcp_fix_links( string $answer, string $site ): string {
	if ( ! str_contains( $answer, '127.0.0.1:' ) ) {
		return $answer;
	}
	$flags   = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION;
	$decoded = json_decode( $answer );
	foreach ( $decoded->result->content ?? array() as $part ) {
		$data = json_decode( $part->text ?? '' );
		if ( is_object( $data ) || is_array( $data ) ) {
			$part->text = json_encode( cortext_mcp_localize( $data, $site ), $flags );
		}
	}
	return json_encode( cortext_mcp_localize( $decoded, $site ), $flags );
}

/**
 * Answers a message without asking the site.
 *
 * @param mixed               $id   ID of the message.
 * @param array<string,mixed> $body Result or error.
 */
function cortext_mcp_answer( $id, array $body ): void {
	fwrite(
		STDOUT,
		json_encode(
			array(
				'jsonrpc' => '2.0',
				'id'      => $id,
			) + $body
		) . "\n"
	);
	fflush( STDOUT );
}

$cortext_mcp_site       = $argv[1] ?? '';
$cortext_mcp_initialize = '';
$cortext_mcp_ledger     = new Cortext_AI_Ledger( $cortext_mcp_site );
$cortext_mcp_session    = bin2hex( random_bytes( 8 ) );
$cortext_mcp_introduced = false;

while ( false !== ( $cortext_mcp_line = fgets( STDIN ) ) ) {
	$cortext_mcp_line    = trim( $cortext_mcp_line ) . "\n";
	$cortext_mcp_message = json_decode( $cortext_mcp_line, true );
	$cortext_mcp_method  = $cortext_mcp_message['method'] ?? null;
	$cortext_mcp_id      = $cortext_mcp_message['id'] ?? null;

	// Notifications get no answer, and the server does nothing with them.
	if ( "\n" === $cortext_mcp_line || ( $cortext_mcp_method && null === $cortext_mcp_id ) ) {
		continue;
	}

	$cortext_mcp_is_call = 'tools/call' === $cortext_mcp_method;
	if ( ! $cortext_mcp_is_call && ! in_array( $cortext_mcp_method, CORTEXT_MCP_OPEN_METHODS, true ) ) {
		cortext_mcp_answer(
			$cortext_mcp_id,
			array(
				'error' => array(
					'code'    => -32601,
					'message' => 'Cortext does not support this message.',
				),
			)
		);
		continue;
	}

	// The server needs to know who it's talking to, so each process hears the
	// AI tool introduce itself first.
	if ( 'initialize' === $cortext_mcp_method ) {
		$cortext_mcp_initialize = '';
	}

	// Tools give their name when they connect or, since the 2026-07-28 protocol,
	// with every message.
	$cortext_mcp_params = $cortext_mcp_message['params'] ?? array();
	if ( ! $cortext_mcp_introduced ) {
		$cortext_mcp_client = $cortext_mcp_params['clientInfo'] ?? $cortext_mcp_params['_meta']['io.modelcontextprotocol/clientInfo'] ?? array();
		$cortext_mcp_ledger->introduce( $cortext_mcp_session, mb_substr( (string) ( $cortext_mcp_client['name'] ?? '' ), 0, 60 ) );
		$cortext_mcp_introduced = true;
	}

	$cortext_mcp_roots = array();
	do {
		if ( $cortext_mcp_is_call ) {
			$cortext_mcp_access = cortext_mcp_wait_for_access( $cortext_mcp_ledger, $cortext_mcp_session );
			if ( Cortext_AI_Ledger::ALLOWED !== $cortext_mcp_access['state'] ) {
				cortext_mcp_answer(
					$cortext_mcp_id,
					array(
						'result' => array(
							'content' => array(
								array(
									'type' => 'text',
									'text' => cortext_mcp_refusal( $cortext_mcp_access['state'] ),
								),
							),
							'isError' => true,
						),
					)
				);
				continue 2;
			}
			$cortext_mcp_roots = $cortext_mcp_access['roots'];
		}
		$cortext_mcp_answer = cortext_mcp_ask( $cortext_mcp_site, $cortext_mcp_initialize . $cortext_mcp_line, $cortext_mcp_roots );
		// An answer prepared before the person turned this off, stopped the tool
		// or limited what it reads, doesn't leave.
	} while ( $cortext_mcp_is_call && $cortext_mcp_ledger->access( $cortext_mcp_session ) !== $cortext_mcp_access );

	if ( $cortext_mcp_is_call ) {
		$cortext_mcp_ledger->record(
			array( 'session' => $cortext_mcp_session )
			+ cortext_mcp_what_it_read( (string) ( $cortext_mcp_params['name'] ?? '' ), (array) ( $cortext_mcp_params['arguments'] ?? array() ), $cortext_mcp_answer )
		);
	}
	if ( 'initialize' === $cortext_mcp_method ) {
		$cortext_mcp_initialize = $cortext_mcp_line;
	}

	// Without an answer to this message, the last line is missing or belongs
	// to the introduction.
	$cortext_mcp_decoded = json_decode( $cortext_mcp_answer, true );
	if ( ! is_array( $cortext_mcp_decoded ) || ( $cortext_mcp_decoded['id'] ?? null ) !== $cortext_mcp_id ) {
		cortext_mcp_answer(
			$cortext_mcp_id,
			array(
				'error' => array(
					'code'    => -32603,
					'message' => "Couldn't get an answer from Cortext. Open the Cortext app to check that it works before trying again.",
				),
			)
		);
		continue;
	}

	$cortext_mcp_answer = cortext_mcp_fix_links( $cortext_mcp_answer, $cortext_mcp_site );
	fwrite( STDOUT, $cortext_mcp_answer . "\n" );
	fflush( STDOUT );
}

$cortext_mcp_ledger->leave( $cortext_mcp_session );
