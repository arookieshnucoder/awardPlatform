package wtf.hackhub.application.idea;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;

import java.util.UUID;

/** Voting rules for hackathons-backed awards. Registered events have their own versioned definitions. */
@Service
public class LegacyVotingRules {
	private final HackathonRepository awards;
	private final int perCategory;
	private final int perAward;

	public LegacyVotingRules(HackathonRepository awards, @Value("${app.voting.max-votes-per-track:4}") int perCategory,
			@Value("${app.voting.max-individual-votes-per-award:5}") int perAward) {
		this.awards = awards;
		this.perCategory = perCategory;
		this.perAward = perAward;
	}

	public record Rules(boolean digitalPioneer, int teamPerCategory, int individualLimit, String individualScope,
			Integer departmentLimit) {}

	public record Binding(UUID digitalPioneerId, Rules bdRules, Rules otherRules) {
		public Rules forAward(UUID award) {
			return award.equals(digitalPioneerId) ? bdRules : otherRules;
		}
	}

	/** Read the explicit ID once per ballot or listing, even when listing many awards. */
	public Binding current() {
		return new Binding(awards.findDigitalPioneerCampaignId().orElse(null),
				new Rules(true, 5, perAward, "award", null), new Rules(false, 3, perCategory, "category", 2));
	}
}
