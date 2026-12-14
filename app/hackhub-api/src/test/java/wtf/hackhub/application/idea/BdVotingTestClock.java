package wtf.hackhub.application.idea;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

/** Exercise BD voting rules during the campaign, independently of the CI runner's date. */
@TestConfiguration
class BdVotingTestClock {
	@Bean
	@Primary
	Clock duringBdVoting() {
		return Clock.fixed(Instant.parse("2026-12-05T00:00:00Z"), ZoneOffset.UTC);
	}
}
