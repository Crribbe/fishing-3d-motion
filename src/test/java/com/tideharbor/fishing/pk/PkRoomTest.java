package com.tideharbor.fishing.pk;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

/** Pure rules of a PK room: bots, team split, winner and the tie-breaker. */
class PkRoomTest {

    private PkRoom room(int hostId) {
        return new PkRoom("ABC123", PkMode.DUO_2V2, hostId, 1_000L);
    }

    @Test
    void fillingWithBotsCompletesTheMatchAndKeepsHostsScoreable() {
        PkRoom room = room(7);
        room.addMember(new PkMember(7, "host", false));

        List<PkMember> bots = room.fillWithBots(3, List.of("阿海"), 2_000L);

        assertThat(bots).hasSize(3);
        assertThat(room.memberList()).hasSize(4);
        assertThat(room.memberList()).filteredOn(PkMember::bot).hasSize(3);
        assertThat(room.memberList()).allSatisfy(member -> assertThat(member.bot() || member.playerId() == 7).isTrue());
    }

    @Test
    void higherTotalWins() {
        PkRoom room = room(1);
        PkMember a = new PkMember(1, "a", false);
        PkMember b = new PkMember(2, "b", false);
        a.team(PkTeam.A);
        b.team(PkTeam.B);
        room.addMember(a);
        room.addMember(b);

        a.addCatch(40);
        a.addCatch(35);
        b.addCatch(60);

        assertThat(room.score(PkTeam.A)).isEqualTo(75);
        assertThat(room.score(PkTeam.B)).isEqualTo(60);
        assertThat(room.winner()).isEqualTo(PkTeam.A);
    }

    @Test
    void equalTotalsAreDecidedByTheSingleMostValuableFish() {
        PkRoom room = room(1);
        PkMember a = new PkMember(1, "a", false);
        PkMember b = new PkMember(2, "b", false);
        a.team(PkTeam.A);
        b.team(PkTeam.B);
        room.addMember(a);
        room.addMember(b);

        a.addCatch(30);
        a.addCatch(70);
        b.addCatch(50);
        b.addCatch(50);

        assertThat(room.score(PkTeam.A)).isEqualTo(room.score(PkTeam.B));
        assertThat(room.winner()).isEqualTo(PkTeam.A);
    }

    @Test
    void identicalScoresAndBestFishAreADraw() {
        PkRoom room = room(1);
        PkMember a = new PkMember(1, "a", false);
        PkMember b = new PkMember(2, "b", false);
        a.team(PkTeam.A);
        b.team(PkTeam.B);
        room.addMember(a);
        room.addMember(b);

        a.addCatch(50);
        b.addCatch(50);

        assertThat(room.winner()).isNull();
    }
}
