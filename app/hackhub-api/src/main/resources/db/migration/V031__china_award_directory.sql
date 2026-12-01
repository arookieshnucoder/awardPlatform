CREATE TABLE award_events (
    id uuid PRIMARY KEY,
    slug varchar(63) NOT NULL UNIQUE,
    entry_type text NOT NULL CHECK (entry_type IN ('legacy', 'configured')),
    legacy_hackathon_id uuid UNIQUE REFERENCES hackathons(id) ON DELETE SET NULL,
    owner_profile_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
    featured_order integer UNIQUE CHECK (featured_order > 0),
    current_version integer NOT NULL CHECK (current_version > 0),
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (entry_type = 'legacy' OR legacy_hackathon_id IS NULL)
);

CREATE TABLE award_event_versions (
    event_id uuid REFERENCES award_events(id) ON DELETE CASCADE,
    version integer CHECK (version > 0),
    definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
    created_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, version)
);

ALTER TABLE award_events ADD CONSTRAINT award_events_current_version_fk
    FOREIGN KEY (id, current_version) REFERENCES award_event_versions(event_id, version)
    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE award_follows (
    profile_id uuid REFERENCES profiles(id) ON DELETE CASCADE,
    event_id uuid REFERENCES award_events(id) ON DELETE CASCADE,
    PRIMARY KEY (profile_id, event_id)
);

CREATE TABLE award_event_images (
    event_id uuid REFERENCES award_events(id) ON DELETE CASCADE,
    id uuid,
    purpose text NOT NULL CHECK (purpose IN ('cover', 'background')),
    object_key text NOT NULL UNIQUE,
    PRIMARY KEY (event_id, id)
);

-- The legacy entry points to the existing BD route. A production campaign UUID
-- can be linked after it has been confirmed, independently of this migration.
INSERT INTO award_events (id, slug, entry_type, featured_order, current_version, published_at)
VALUES
    ('59dcadd3-8437-43cb-ae3d-ed8350091718', 'rbcn-excellent-team-2026', 'configured', 1, 1, now()),
    ('d217a2f5-fdb2-4c16-b990-ea018d703e93', 'bdcn-digital-pioneer-2026', 'legacy', 2, 1, now());

INSERT INTO award_event_versions (event_id, version, definition) VALUES
('59dcadd3-8437-43cb-ae3d-ed8350091718', 1, $rbcn$
{
  "title": {"en": "2026 RBCN Excellent Team Award", "zh": "2026 RBCN 卓越团队奖"},
  "organizer": "RBCN",
  "summary": {"en": "Four award tracks recognise teams across Bosch China.", "zh": "面向博世中国团队，设有四条奖项赛道。"},
  "nominationType": "team",
  "tracks": [
    {"id":"customer","name":{"en":"Customer-Centric Growth","zh":"聚力共赢"}},
    {"id":"innovation","name":{"en":"Innovation Breakthrough","zh":"创变未来"}},
    {"id":"collaboration","name":{"en":"Collaborative Excellence","zh":"协同共进"}},
    {"id":"delivery","name":{"en":"Delivery Commitment","zh":"使命必达"}}
  ],
  "timezone": "Asia/Shanghai",
  "windows": {
    "nomination": {"opensAt":"2026-12-07T00:00:00+08:00","closesAt":"2026-12-21T00:00:00+08:00"},
    "approval": {"opensAt":"2026-12-21T00:00:00+08:00","closesAt":"2026-12-22T00:00:00+08:00"},
    "voting": {"opensAt":"2026-12-22T00:00:00+08:00","closesAt":"2027-01-05T00:00:00+08:00"}
  },
  "poolMode": "separate",
  "forms": {"team": [
    {"key":"team_name","label":"Team Name","type":"text","required":true},
    {"key":"team_photo","label":"Team Photo","type":"image","required":true},
    {"key":"core_members","label":"Core Team Members","type":"members","required":true},
    {"key":"background","label":"Background & Goals","type":"richText","required":true,"maxWords":300},
    {"key":"achievements","label":"Key Achievements & Business Impact","type":"richText","required":true,"maxWords":500},
    {"key":"values","label":"Values in Action","type":"richText","required":true,"maxWords":500},
    {"key":"recommendation","label":"One-sentence Recommendation","type":"text","required":true,"maxWords":100},
    {"key":"attachment","label":"Supporting Attachment","type":"attachment","required":false}
  ]},
  "rules": {"en":"Dates are planned. Representative voting rules will be confirmed by the organiser.","zh":"日程暂定，代表投票规则由主办方确认。"}
}
$rbcn$::jsonb),
('d217a2f5-fdb2-4c16-b990-ea018d703e93', 1, $bd$
{
  "title": {"en":"2026 BDCN Digital Pioneer Award","zh":"2026 BDCN 数字先锋奖"},
  "organizer":"BDCN",
  "summary":{"en":"Individual and team recognition for digital projects across BD China.","zh":"面向 BD 中国的数字化项目，同时设个人奖与团队奖。"},
  "nominationType":"both",
  "tracks":[
    {"id":"customer","name":{"en":"Customer Values","zh":"客户价值"}},
    {"id":"innovation","name":{"en":"Innovation Breakthrough","zh":"创新突破"}},
    {"id":"collaboration","name":{"en":"Collaboration to Win","zh":"协作共赢"}}
  ],
  "timezone":"Asia/Shanghai",
  "windows": {},
  "poolMode":"separate"
}
$bd$::jsonb);
