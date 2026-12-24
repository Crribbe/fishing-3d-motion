package com.tideharbor.fishing.pk;

/** Who a PK participant fights for. */
public enum PkTeam {

    A,
    B;

    public String letter() {
        return name();
    }

    public PkTeam other() {
        return this == A ? B : A;
    }
}
